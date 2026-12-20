import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import worker from '../../worker/src/index.js';
import { createClient, fetchAdministration, fetchMutations, listAdministrations, listFinancialAccounts, MoneybirdError, periodEnd } from '../../src/js/bank/moneybird.js';
import { applyPlan } from '../../src/js/domain/moneybird/apply.js';
import { buildPlan, buildLines, dayOf, decimalToCents, quantityToHundredths } from '../../src/js/domain/moneybird/map.js';
import { parseData } from '../../src/js/store/schema.js';
import { mockMoneybird, MUTATIONS, TOKEN } from '../helpers/mock-moneybird.js';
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
    const receipt = plan.expenses.find((e) => e.src === 'moneybird:rc:7001');
    assert.deepEqual([receipt.party, receipt.paidDate, receipt.amount], ['Onbekend', '2026-10-15', 1210]);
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

describe('mock data is consistent', () => {
  it('has the made-up transactions the tests rely on', () => {
    assert.equal(MUTATIONS.length, 6);
  });
});
