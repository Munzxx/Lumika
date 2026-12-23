import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import worker from '../../worker/src/index.js';
import { cleanRelayUrl, createClient, fetchAdministration, fetchMutations, listAdministrations, listFinancialAccounts, MoneybirdError, periodEnd } from '../../src/js/bank/moneybird.js';
import { applyPlan } from '../../src/js/domain/moneybird/apply.js';
import { bankPaymentsByDocument, buildPlan, buildLines, dayOf, decimalToCents, mapExpense, paymentsOf, quantityToHundredths, readTaxRates } from '../../src/js/domain/moneybird/map.js';
import { parseData } from '../../src/js/store/schema.js';
import { fakeAppsScript, SCRIPT_URL } from '../helpers/fake-apps-script.js';
import { mockMoneybird, MUTATIONS, TAX_RATES, TOKEN } from '../helpers/mock-moneybird.js';
import { dataWith, sale } from './helpers.js';

const PROXY = 'https://lumika-test.example.workers.dev';
const direct = (mock) => (url, init) => mock.handle(new Request(url, init));
const noSleep = async () => {};

describe('reading amounts and days', () => {
  it('reads decimal texts exactly and refuses anything unclear', () => {
    assert.equal(decimalToCents('121.0'), 12100);
    assert.equal(decimalToCents('-12.10'), -1210);
    assert.equal(decimalToCents('0.07'), 7);
    assert.equal(decimalToCents(33.33), 3333);
    assert.equal(decimalToCents('10.500'), 1050);
    for (const bad of ['10.005', '', null, undefined, 'abc', '1,5', '1e3', '--1']) assert.ok(Number.isNaN(decimalToCents(bad)), String(bad));
    assert.ok(Number.isNaN(decimalToCents('99999999999999999')));
  });
  it('reads quantities in hundredths', () => {
    assert.equal(quantityToHundredths('2.5'), 250);
    assert.equal(quantityToHundredths('1.0'), 100);
    assert.ok(Number.isNaN(quantityToHundredths('1.005')));
    assert.ok(Number.isNaN(quantityToHundredths('-1')));
    assert.ok(Number.isNaN(quantityToHundredths('0')));
  });
  it('turns a timestamp into the day in the Netherlands', () => {
    assert.equal(dayOf('2026-11-04'), '2026-11-04');
    assert.equal(dayOf('2026-11-04T23:30:00.000Z'), '2026-11-05');
    assert.equal(dayOf('2026-07-04T22:30:00+00:00'), '2026-07-05');
    assert.equal(dayOf('2026-02-30'), '');
    assert.equal(dayOf('nonsense'), '');
    assert.equal(dayOf(null), '');
  });
  it('builds invoice lines that add up to the net total, or none', () => {
    const detail = (amount, total, desc = 'Werk') => ({ description: desc, amount_decimal: amount, total_price_excl_tax_with_discount: total });
    assert.deepEqual(buildLines([detail('2.5', '100.0')], 10000), [{ desc: 'Werk', qty100: 250, unit: 4000 }]);
    assert.equal(buildLines([detail('1.0', '100.0')], 9999), null);
    assert.equal(buildLines([detail('1.0', '100.0', '')], 10000), null);
    // a price that does not divide into whole cents falls back to one unit
    assert.deepEqual(buildLines([detail('3.0', '10.00')], 1000), [{ desc: 'Werk', qty100: 100, unit: 1000 }]);
  });
});

describe('Moneybird client', () => {
  it('sends the token only as a Bearer header, reads administrations and accounts, keeps no account number', async () => {
    const mock = mockMoneybird();
    const client = createClient({ token: ` ${TOKEN} `, fetchImpl: direct(mock) });
    assert.deepEqual(await listAdministrations(client), [{ id: '1001', name: 'Testbedrijf', currency: 'EUR', country: 'NL' }]);
    const accounts = await listFinancialAccounts(client, '1001');
    assert.deepEqual(accounts[0], { id: '501', name: 'Zakelijk', type: 'bank_account', currency: 'EUR', last4: '6789' });
    assert.ok(!JSON.stringify(accounts).includes('NL00TEST0123456789'));
    assert.ok(mock.log.every((line) => line.startsWith('GET ') && !line.includes(TOKEN)), 'only GET calls, token not in the address');
    assert.equal(mock.headersSeen[0].authorization, `Bearer ${TOKEN}`);
    assert.ok(mock.log[0].startsWith('GET /api/v2/administrations.json'));
  });

  it('says what is wrong without ever repeating the token', async () => {
    const mock = mockMoneybird();
    const wrong = 'wrong-token-1234567890-secret';
    const client = createClient({ token: wrong, fetchImpl: direct(mock) });
    await assert.rejects(listAdministrations(client), (error) => {
      assert.ok(error instanceof MoneybirdError);
      assert.equal(error.kind, 'auth');
      assert.ok(!error.message.includes(wrong));
      return true;
    });
    assert.throws(() => createClient({ token: '' }), /token/);
    assert.throws(() => createClient({ token: 'a b' }), /tekens/);
    const offline = createClient({ token: TOKEN, fetchImpl: async () => { throw new TypeError('Failed to fetch'); } });
    await assert.rejects(listAdministrations(offline), (error) => error.kind === 'network' && /Worker/.test(error.message) && !error.message.includes(TOKEN));
    const forbidden = createClient({ token: TOKEN, fetchImpl: async () => new Response('{"error":"Forbidden"}', { status: 403 }) });
    await assert.rejects(listAdministrations(forbidden), (error) => error.kind === 'scope' && /rechten/.test(error.message));
  });

  it('waits and tries again when Moneybird asks for it, and gives up after a few times', async () => {
    const mock = mockMoneybird({ tooMany: { fails: 2, retryAfter: 7 } });
    const waits = [];
    const client = createClient({ token: TOKEN, fetchImpl: direct(mock), sleep: async (ms) => waits.push(ms), onWait: () => {} });
    assert.equal((await listAdministrations(client)).length, 1);
    assert.deepEqual(waits, [7000, 7000]);
    const stuck = mockMoneybird({ tooMany: { fails: 99 } });
    const tired = createClient({ token: TOKEN, fetchImpl: direct(stuck), sleep: noSleep });
    await assert.rejects(listAdministrations(tired), (error) => error.kind === 'rate');
  });

  it('keeps to the limit of requests per five minutes', async () => {
    const mock = mockMoneybird();
    let clock = 0;
    const waits = [];
    const client = createClient({ token: TOKEN, fetchImpl: direct(mock), now: () => clock, sleep: async (ms) => { waits.push(ms); clock += ms; }, onWait: () => {} });
    for (let i = 0; i < 141; i += 1) await client.get('/administrations');
    assert.equal(waits.length, 1);
    assert.ok(waits[0] >= 300_000 - 1000 && waits[0] <= 302_000, String(waits[0]));
    assert.equal(client.requests(), 141);
  });

  it('splits a month that comes back full, so no transaction is lost', async () => {
    const many = Array.from({ length: 130 }, (_, i) => ({ id: String(2000 + i), financial_account_id: '501', date: `2026-10-${String((i % 28) + 1).padStart(2, '0')}`, amount: '1.0', message: '', payments: [] }));
    const mock = mockMoneybird({ mutations: many });
    const client = createClient({ token: TOKEN, fetchImpl: direct(mock) });
    const result = await fetchMutations(client, '1001', '2026-10-01', '2026-10-31');
    assert.equal(result.rows.length, 130);
    assert.deepEqual(result.issues, []);
    assert.ok(mock.log.length > 2, 'the month was split');
  });

  it('limits a period to ten years', () => {
    assert.equal(periodEnd('2026-01-01', '2026-11-08'), '2027-12-31');
    assert.equal(periodEnd('2010-01-01', '2026-11-08'), '2019-12-31');
  });

  it('goes through the Worker when an address is given, and the Worker forwards only reads', async () => {
    const mock = mockMoneybird();
    const seen = [];
    const fetchImpl = (url, init) => worker.fetch(new Request(url, init), {}, undefined, (upstream, options) => {
      seen.push({ url: String(upstream), options });
      return mock.handle(new Request(upstream, options));
    });
    const client = createClient({ token: TOKEN, proxy: PROXY, fetchImpl });
    assert.equal((await listAdministrations(client)).length, 1);
    const raw = await fetchAdministration(client, { administrationId: '1001', since: '2026-10-01', today: '2026-11-08', accountIds: ['501'], parts: { contacts: true, sales: true, purchases: true, bank: true } });
    assert.equal(raw.sales.length, 6);
    assert.ok(seen.every((s) => s.url.startsWith('https://moneybird.com/api/v2/') && s.options.method === 'GET'));
    assert.equal(seen[0].options.headers.get('authorization'), `Bearer ${TOKEN}`);
    assert.equal(seen[0].options.headers.get('cookie'), null);

    const call = (path, init = {}) => worker.fetch(new Request(`${PROXY}${path}`, init), {}, undefined, async () => { throw new Error('must not be reached'); });
    const auth = { Authorization: `Bearer ${TOKEN}` };
    for (const [path, init] of [
      ['/moneybird/api/v2/1001/sales_invoices.json', { method: 'POST', headers: auth, body: '{}' }],
      ['/moneybird/api/v2/1001/sales_invoices/5001.json', { headers: auth }],
      ['/moneybird/api/v2/1001/ledger_accounts.json', { headers: auth }],
      ['/moneybird/api/v2/1001/sales_invoices.json?page=1&evil=1', { headers: auth }],
      ['/moneybird/api/v2/1001/sales_invoices.json?filter=state:all', { headers: auth }],
      ['/moneybird/api/v2/abc/contacts.json', { headers: auth }],
      ['/moneybird/api/v2/1001/contacts.json', {}],
      ['/moneybird/other', { headers: auth }],
    ]) {
      const response = await call(path, init);
      assert.ok([400, 401, 403].includes(response.status), `${path} gave ${response.status}`);
    }
  });
});

describe('Moneybird plan', () => {
  const all = { contacts: true, sales: true, purchases: true, bank: true };
  async function fetched(data = dataWith()) {
    const mock = mockMoneybird();
    const client = createClient({ token: TOKEN, fetchImpl: direct(mock) });
    const raw = await fetchAdministration(client, { administrationId: '1001', since: '2026-10-01', today: '2026-11-08', accountIds: ['501'], parts: all });
    return { raw, data, plan: buildPlan(raw, data) };
  }

  it('maps invoices with lines, status, dates and the customer as printed', async () => {
    const { plan } = await fetched();
    const first = plan.sales.find((s) => s.number === '2026-0001');
    assert.equal(first.amount, 10000);
    assert.equal(first.vatRate, 21);
    assert.equal(first.status, 'paid');
    assert.equal(first.paidDate, '2026-10-20');
    assert.equal(first.due, '2026-10-19');
    assert.equal(first.src, 'moneybird:si:5001');
    assert.deepEqual(first.invoice.lines, [{ desc: 'Advies', qty100: 250, unit: 4000 }]);
    assert.equal(first.invoice.ref, 'Order 77');
    assert.equal(first.invoice.delivery, '2026-10-05');
    assert.equal(first.invoice.sentAt, Date.parse('2026-10-05T12:00:00Z'));
    assert.deepEqual(first.invoice.buyer, { address: 'Teststraat 1', city: '1234 AB Testdorp', email: 'factuur@klant-een.example', btw: 'NL000000000B01' });
    const second = plan.sales.find((s) => s.number === '2026-0002');
    assert.equal(second.amount, 8999);
    assert.equal(second.status, 'open');
    assert.equal(second.party, 'Piet Proef');
    assert.equal(second.desc, 'Dienst e.a.');
    assert.deepEqual(second.invoice.lines.map((l) => [l.qty100, l.unit]), [[300, 3333], [100, -1000]]);
    assert.deepEqual(second.warnings, []);
    const off = plan.sales.find((s) => s.number === '2026-0005');
    assert.match(off.warnings[0], /1 cent/);
  });

  it('skips what does not fit, with a reason, and guesses nothing', async () => {
    const { plan } = await fetched();
    assert.equal(plan.sales.length, 3);
    assert.equal(plan.ignored.drafts, 1);
    const reasons = Object.fromEntries(plan.skipped.map((s) => [s.label, s.reason]));
    assert.match(reasons['Factuur 2026-0003'], /meerdere btw-tarieven \(21% en 9%\)/);
    assert.match(reasons['Factuur 2026-0004'], /creditfactuur/);
    assert.match(reasons['Inkoopfactuur INK-3'], /nog niet verwerkt/);
    assert.match(reasons['Bon Bon 2'], /niet in euro/);
    assert.ok(plan.skipped.some((s) => s.group === 'Contacten' && s.reason === 'geen naam'));
    assert.ok(plan.skipped.some((s) => s.group === 'Contacten' && /twee keer/.test(s.reason)));
  });

  it('maps purchases and receipts to expenses with the total including btw', async () => {
    const { plan } = await fetched();
    assert.equal(plan.expenses.length, 3);
    const paid = plan.expenses.find((e) => e.src === 'moneybird:pi:6001');
    assert.deepEqual([paid.amount, paid.vatRate, paid.cat, paid.bizPct, paid.paidDate, paid.party, paid.desc, paid.status], [6050, 21, 'Overig', 100, '2026-10-12', 'Leverancier X', 'INK-1', undefined]);
    const open = plan.expenses.find((e) => e.src === 'moneybird:pi:6002');
    assert.deepEqual([open.amount, open.vatRate, open.status], [1090, 9, 'open']);
    // A saved receipt with no payment anywhere in Moneybird is not paid (see "saved documents" below)
    const receipt = plan.expenses.find((e) => e.src === 'moneybird:rc:7001');
    assert.deepEqual([receipt.party, receipt.status, receipt.paidDate, receipt.amount], ['Onbekend', 'open', undefined, 1210]);
  });

  it('maps bank transactions without account numbers, and finds which invoice each paid', async () => {
    const { plan } = await fetched();
    assert.equal(plan.bank.length, 5);
    const text = JSON.stringify(plan);
    assert.ok(!text.includes('NL00TEST'), 'no account number in the plan');
    const second = plan.bank.find((l) => l.key === 'moneybird:fm:8002');
    assert.equal(second.desc, 'Inkoop INK-1 van [IBAN]');
    assert.equal(second.amount, -6050);
    assert.deepEqual(second.links, ['moneybird:pi:6001']);
    assert.ok(!plan.bank.some((l) => l.key === 'moneybird:fm:8006'), 'an account that was not chosen is left out');
  });

  it('gives contacts a type from how they were used', async () => {
    const { plan } = await fetched();
    assert.deepEqual(plan.contacts.map((c) => [c.name, c.type]), [['Klant Een BV', 'klant'], ['Piet Proef', 'klant'], ['Leverancier X', 'leverancier']]);
    assert.equal(plan.contacts[0].email, 'factuur@klant-een.example');
    assert.equal(plan.contacts[0].city, '1234 AB Testdorp');
  });

  it('warns about a KOR administration and refuses a number that is already used', async () => {
    const data = dataWith({ entries: [sale({ number: '2026-0001', src: '' })] });
    data.company.kor = true;
    const { plan } = await fetched(data);
    assert.ok(plan.skipped.some((s) => s.label === 'Factuur 2026-0001' && /staat al in Lumika/.test(s.reason)));
    assert.match(plan.sales.find((s) => s.number === '2026-0002').warnings[0], /KOR/);
  });

  it('books everything valid, links what can be linked, and a second run adds nothing', async () => {
    const { raw, data, plan } = await fetched();
    const result = applyPlan(data, plan);
    assert.deepEqual([result.sales, result.expenses, result.bank, result.contacts.added], [3, 3, 5, 3]);
    assert.equal(result.linked, 3);
    const line = (key) => data.bankLines.find((l) => l.key === key);
    const entry = (src) => data.entries.find((e) => e.src === src);
    assert.deepEqual([line('moneybird:fm:8001').status, line('moneybird:fm:8001').entryIds], ['linked', [entry('moneybird:si:5001').id]]);
    assert.equal(line('moneybird:fm:8002').status, 'linked');
    assert.equal(line('moneybird:fm:8004').status, 'linked');
    assert.equal(line('moneybird:fm:8003').status, 'open');
    assert.equal(line('moneybird:fm:8005').status, 'open', 'an invoice belongs to one bank line only');
    assert.doesNotThrow(() => parseData(JSON.parse(JSON.stringify(data))), 'the booked data passes the schema');

    const again = buildPlan(raw, data);
    assert.deepEqual([again.sales.length, again.expenses.length, again.bank.length], [0, 0, 0]);
    assert.deepEqual(again.known, { sales: 3, expenses: 3, bank: 5, contacts: 3 });
    assert.equal(again.contacts.length, 0);
    const second = applyPlan(data, plan); // even the old plan adds nothing twice
    assert.deepEqual([second.sales, second.expenses, second.bank, second.contacts.added], [0, 0, 0, 0]);
    assert.equal(data.entries.length, 6);
  });

  it('completes existing contacts and never overwrites them', async () => {
    const data = dataWith({ contacts: [{ id: 'c1', name: 'klant een bv', type: 'leverancier', kvk: '', btw: 'EIGEN', email: '', address: '', city: '', note: 'x' }] });
    const { plan } = await fetched(data);
    const result = applyPlan(data, plan);
    assert.deepEqual([result.contacts.added, result.contacts.updated], [2, 1]);
    const contact = data.contacts.find((c) => c.id === 'c1');
    assert.deepEqual([contact.type, contact.btw, contact.kvk, contact.email, contact.note], ['beide', 'EIGEN', '12345678', 'factuur@klant-een.example', 'x']);
  });

  it('does not keep the token anywhere in the plan or the data', async () => {
    const { data, plan } = await fetched();
    applyPlan(data, plan);
    assert.ok(!JSON.stringify([plan, data]).includes(TOKEN));
  });
});

describe('saved documents are judged by their payments', () => {
  const rates = readTaxRates(TAX_RATES);
  const document = (extra = {}) => ({
    id: '6100', contact_id: null, contact: null, reference: 'DOC-1', date: '2026-10-01', state: 'saved', currency: 'EUR',
    total_price_excl_tax: '100.0', total_price_incl_tax: '121.0', payments: [],
    details: [{ id: 'd1', tax_rate_id: '1', description: 'Dienst', amount_decimal: '1.0', total_price_excl_tax_with_discount: '100.0' }],
    ...extra,
  });
  const map = (doc, bank = [], kind = 'purchase') => mapExpense(doc, kind, { rates, bankPayments: bankPaymentsByDocument(bank) });
  const mutation = (payments, date = '2026-11-02') => ({ id: 'm1', date, amount: '-121.0', payments });

  it('books a document that is paid in full as paid, on the last payment day', () => {
    const own = map(document({ payments: [{ id: 'p1', price: '121.0', payment_date: '2026-10-20' }] }));
    assert.deepEqual([own.entry.paidDate, own.entry.status, own.basis, own.warnings], ['2026-10-20', undefined, 'paid', []]);
    const split = map(document({ payments: [{ id: 'p1', price: '60.5', payment_date: '2026-10-20' }, { id: 'p2', price: '60.5', payment_date: '2026-10-25' }] }));
    assert.deepEqual([split.entry.paidDate, split.basis], ['2026-10-25', 'paid']);
  });

  it('uses a bank transaction that points to the document, and the day of the transaction when the payment has none', () => {
    const viaBank = map(document(), [mutation([{ id: 'p9', invoice_type: 'Document', invoice_id: '6100', price: '121.0' }], '2026-11-02')]);
    assert.deepEqual([viaBank.entry.paidDate, viaBank.basis], ['2026-11-02', 'paid']);
    const other = map(document(), [mutation([{ id: 'p9', invoice_type: 'Document', invoice_id: '6999', price: '121.0' }])]);
    assert.equal(other.basis, 'none');
  });

  it('counts a payment once when it is on the document and in the transaction', () => {
    const doc = document({ payments: [{ id: 'p1', price: '60.5', payment_date: '2026-10-20' }] });
    const twice = map(doc, [mutation([{ id: 'p1', invoice_type: 'Document', invoice_id: '6100', price: '60.5', payment_date: '2026-10-20' }])]);
    assert.equal(twice.basis, 'partial');
    assert.equal(paymentsOf(doc, bankPaymentsByDocument([mutation([{ id: 'p1', invoice_type: 'Document', invoice_id: '6100', price: '60.5' }])])).cents, 6050);
  });

  it('books a document without payments, or with too little, as not yet paid', () => {
    const none = map(document());
    assert.deepEqual([none.entry.status, none.entry.paidDate, none.basis, none.warnings], ['open', undefined, 'none', []]);
    const partial = map(document({ payments: [{ id: 'p1', price: '60.5', payment_date: '2026-10-20' }] }));
    assert.deepEqual([partial.entry.status, partial.basis], ['open', 'partial']);
    assert.match(partial.warnings[0], /€ 60,50 van € 121,00/);
    const unreadable = map(document({ payments: [{ id: 'p1', payment_date: '2026-10-20' }] }));
    assert.deepEqual([unreadable.entry.status, unreadable.basis], ['open', 'unreadable']);
    assert.match(unreadable.warnings[0], /niet te lezen/);
  });

  it('treats receipts the same way', () => {
    const receipt = map(document({ payments: [{ id: 'p1', price: '121.0', payment_date: '2026-10-20' }] }), [], 'receipt');
    assert.deepEqual([receipt.entry.paidDate, receipt.entry.src], ['2026-10-20', 'moneybird:rc:6100']);
    assert.equal(map(document(), [], 'receipt').entry.status, 'open');
  });

  it('keeps the other states as they were, and names an unknown state', () => {
    assert.equal(map(document({ state: 'paid', paid_at: '2026-10-12', payments: [] })).entry.paidDate, '2026-10-12');
    assert.equal(map(document({ state: 'open' })).entry.status, 'open');
    assert.match(map(document({ state: 'new' })).skip, /nog niet verwerkt/);
    assert.match(map(document({ state: 'iets-nieuws' })).skip, /onbekende status "iets-nieuws"/);
    assert.equal(map(document({ state: 'saved', revenue_invoice: true })).skip, 'een verkoopfactuur die als document is vastgelegd');
  });

  it('tells in the plan how many were judged how, and what Moneybird sent, without names', async () => {
    const mock = mockMoneybird();
    const client = createClient({ token: TOKEN, fetchImpl: direct(mock) });
    const raw = await fetchAdministration(client, { administrationId: '1001', since: '2026-10-01', today: '2026-11-08', accountIds: ['501'], parts: { contacts: true, sales: true, purchases: true, bank: true } });
    raw.purchases = [
      ...raw.purchases,
      document({ id: '6100', reference: 'GEHEIM-1', contact: { company_name: 'Geheime Leverancier BV' }, payments: [{ id: 'p1', price: '121.0', payment_date: '2026-10-20' }] }),
      document({ id: '6101', reference: 'GEHEIM-2' }),
      document({ id: '6102', reference: 'GEHEIM-3', payments: [{ id: 'p3', price: '10.0', payment_date: '2026-10-20' }] }),
    ];
    const plan = buildPlan(raw, dataWith());
    const text = plan.notes.join('\n');
    assert.match(text, /1 document met de status "opgeslagen" is als betaald overgenomen/);
    assert.match(text, /2 documenten met de status "opgeslagen" hebben geen betaling/, 'the new one and the saved receipt of the mock');
    assert.match(text, /1 document met de status "opgeslagen" is deels betaald/);
    const purchases = plan.stats.find((s) => s.group === 'Inkoopfacturen');
    assert.equal(purchases.total, 6);
    assert.deepEqual(Object.fromEntries(purchases.states), { paid: 1, open: 1, new: 1, saved: 3 });
    assert.equal(purchases.withBankPayments, 1);
    assert.ok(!JSON.stringify(plan.stats).includes('GEHEIM') && !JSON.stringify(plan.stats).includes('Geheime'), 'the counts hold no names');
    const none = buildPlan({ ...raw, mutations: [] }, dataWith());
    assert.ok(none.notes.some((n) => /geen banktransacties opgehaald/.test(n)));
  });
});

describe('mock data is consistent', () => {
  it('has the made-up transactions the tests rely on', () => {
    assert.equal(MUTATIONS.length, 6);
  });
});

describe('through a Google Apps Script of the person (worker/apps-script/Code.gs)', () => {
  const parts = { contacts: true, sales: true, purchases: true, bank: true };

  it('reads everything the same way as a direct call, with only reads sent on to Moneybird', async () => {
    const mock = mockMoneybird();
    const script = fakeAppsScript(mock);
    const client = createClient({ token: TOKEN, proxy: SCRIPT_URL, fetchImpl: script.fetchImpl, sleep: noSleep });
    assert.equal((await listAdministrations(client)).length, 1);
    const raw = await fetchAdministration(client, { administrationId: '1001', since: '2026-10-01', today: '2026-11-08', accountIds: ['501'], parts });
    const reference = await fetchAdministration(createClient({ token: TOKEN, fetchImpl: direct(mockMoneybird()) }), { administrationId: '1001', since: '2026-10-01', today: '2026-11-08', accountIds: ['501'], parts });
    assert.deepEqual(raw, reference);
    assert.ok(script.upstream.length > 5);
    assert.ok(script.upstream.every((u) => u.address.startsWith('https://moneybird.com/api/v2/') && u.options.method === 'get'));
    assert.ok(script.upstream.every((u) => u.options.headers.Authorization === `Bearer ${TOKEN}` && u.options.followRedirects === false));
  });

  it('sends a simple request: text in the body, the token not in the address or a header, no cookies', async () => {
    const script = fakeAppsScript(mockMoneybird());
    const client = createClient({ token: TOKEN, proxy: SCRIPT_URL, fetchImpl: script.fetchImpl });
    await listAdministrations(client);
    const [request] = script.posted;
    assert.equal(request.method, 'POST');
    assert.deepEqual(Object.keys(request.headers), ['Content-Type']);
    assert.match(request.headers['Content-Type'], /^text\/plain/);
    assert.equal(request.credentials, 'omit');
    assert.deepEqual(JSON.parse(request.body), { path: '/api/v2/administrations.json', query: {}, token: TOKEN });
  });

  it('forwards nothing but the listed reads', async () => {
    const mock = mockMoneybird();
    const script = fakeAppsScript(mock);
    const ask = (body) => JSON.parse(script.doPost(typeof body === 'string' ? body : JSON.stringify(body)).text);
    const token = TOKEN;
    for (const [label, body] of [
      ['another path', { path: '/api/v2/1001/sales_invoices/5001.json', query: {}, token }],
      ['a path with a detour', { path: '/api/v2/1001/contacts.json/../../x.json', query: {}, token }],
      ['a path that is not a list', { path: '/api/v2/1001/ledger_accounts.json', query: {}, token }],
      ['another host in the path', { path: '//evil.example/api/v2/administrations.json', query: {}, token }],
      ['an administration that is not a number', { path: '/api/v2/abc/contacts.json', query: {}, token }],
      ['no path', { query: {}, token }],
      ['a path that is not text', { path: 5, query: {}, token }],
    ]) assert.equal(ask(body).status, 403, label);
    for (const [label, query] of [
      ['an unknown query', { page: '1', evil: '1' }],
      ['another filter', { filter: 'state:all' }],
      ['a page that is not a number', { page: '1; drop' }],
      ['a value that is not text', { page: 1 }],
      ['a list as query', ['page']],
      ['a prototype key', { constructor: 'x' }],
    ]) assert.equal(ask({ path: '/api/v2/1001/contacts.json', query, token }).status, 400, label);
    for (const [label, bad] of [['no token', undefined], ['a short token', 'abc'], ['a token with a space', 'abcdefghij klmnop'], ['a token that is not text', 12345678901]]) {
      assert.equal(ask({ path: '/api/v2/administrations.json', query: {}, token: bad }).status, 401, label);
    }
    assert.equal(ask('not json').status, 400);
    assert.equal(ask('').status, 400);
    assert.equal(ask('null').status, 400);
    assert.equal(ask(`{"path":"/api/v2/administrations.json","token":"${'x'.repeat(5000)}"}`).status, 400);
    assert.equal(script.upstream.length, 0, 'nothing may reach Moneybird');
    const refusal = ask({ path: '/x', query: {}, token });
    assert.ok(!JSON.stringify(refusal).includes(token));
  });

  it('shows that it is running when its address is opened', () => {
    const answer = JSON.parse(fakeAppsScript(mockMoneybird()).doGet().text);
    assert.deepEqual(answer, { ok: true, service: 'lumika-moneybird-relay', version: 1 });
  });

  it('passes Moneybird\'s answers and Retry-After on, and the client waits and tries again', async () => {
    const mock = mockMoneybird({ tooMany: { fails: 2, retryAfter: 7 } });
    const script = fakeAppsScript(mock);
    const waits = [];
    const client = createClient({ token: TOKEN, proxy: SCRIPT_URL, fetchImpl: script.fetchImpl, sleep: async (ms) => { waits.push(ms); }, onWait: () => {} });
    assert.equal((await listAdministrations(client)).length, 1);
    assert.deepEqual(waits, [7000, 7000]);
    const wrong = createClient({ token: 'wrong-token-1234567890-secret', proxy: SCRIPT_URL, fetchImpl: fakeAppsScript(mockMoneybird()).fetchImpl });
    await assert.rejects(listAdministrations(wrong), (error) => error.kind === 'auth' && !error.message.includes('wrong-token'));
  });

  it('turns a refused quota or an unreachable Moneybird into a normal answer for the client', async () => {
    const quota = fakeAppsScript(mockMoneybird(), { failWith: 'Service invoked too many times for one day: urlfetch.' });
    assert.equal(JSON.parse(quota.doPost(JSON.stringify({ path: '/api/v2/administrations.json', query: {}, token: TOKEN })).text).status, 429);
    const down = fakeAppsScript(mockMoneybird(), { failWith: 'DNS error: https://moneybird.com/x' });
    const answer = JSON.parse(down.doPost(JSON.stringify({ path: '/api/v2/administrations.json', query: {}, token: TOKEN })).text);
    assert.equal(answer.status, 502);
    assert.ok(!answer.body.includes('DNS') && !answer.body.includes(TOKEN));
  });

  it('explains what is wrong when Google does not answer like the script', async () => {
    const wrongAddress = createClient({ token: TOKEN, proxy: 'https://script.google.com/macros/s/AKfycbOTHER0123456789abc/exec', fetchImpl: fakeAppsScript(mockMoneybird()).fetchImpl });
    await assert.rejects(listAdministrations(wrongAddress), (error) => error.kind === 'network' && /Google-script/.test(error.message) && !error.message.includes(TOKEN));
    const signInPage = async () => new Response('<!doctype html><title>Sign in</title>', { status: 200, headers: { 'Content-Type': 'text/html' } });
    const notDeployed = createClient({ token: TOKEN, proxy: SCRIPT_URL, fetchImpl: signInPage });
    await assert.rejects(listAdministrations(notDeployed), (error) => error.kind === 'network' && /Iedereen/.test(error.message) && !error.message.includes(TOKEN));
    const odd = createClient({ token: TOKEN, proxy: SCRIPT_URL, fetchImpl: async () => new Response('{"status":"x"}') });
    await assert.rejects(listAdministrations(odd), (error) => error.kind === 'network');
  });

  it('recognises the address of a script and of a Worker, and refuses the rest', () => {
    assert.deepEqual(cleanRelayUrl(` ${SCRIPT_URL}/ `), { url: SCRIPT_URL, kind: 'script' });
    assert.deepEqual(cleanRelayUrl('https://script.google.com/a/macros/voorbeeld.nl/s/AKfycbTEST0123456789abcdef/exec'), { url: 'https://script.google.com/a/macros/voorbeeld.nl/s/AKfycbTEST0123456789abcdef/exec', kind: 'script' });
    assert.deepEqual(cleanRelayUrl('https://lumika-test.example.workers.dev/'), { url: 'https://lumika-test.example.workers.dev', kind: 'worker' });
    for (const bad of [
      'https://script.google.com/macros/s/AKfycbTEST0123456789abcdef/dev',
      'https://script.google.com/macros/s/AKfycbTEST0123456789abcdef/exec?x=1',
      'https://script.google.com/macros/s/kort/exec',
      'https://script.google.com/home',
      'http://script.google.com/macros/s/AKfycbTEST0123456789abcdef/exec',
      'https://script.google.com.evil.example/macros/s/AKfycbTEST0123456789abcdef/exec',
      'script.google.com/macros/s/AKfycbTEST0123456789abcdef/exec',
      '',
      'http://example.com',
    ]) assert.ok(cleanRelayUrl(bad).error, bad);
    assert.match(cleanRelayUrl('https://script.google.com/macros/s/AKfycbTEST0123456789abcdef/dev').error, /exec/);
  });
});
