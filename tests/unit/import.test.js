import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, test } from 'node:test';
import { parseExportAmount, parseOptionalAmount } from '../../src/js/domain/import/amounts.js';
import { applyPlan } from '../../src/js/domain/import/apply.js';
import { parseCsv } from '../../src/js/domain/import/csv-parse.js';
import { daysBetween, lastDayOfMonth, parseBankDate, parseEnglishDate, parseEnglishPeriod } from '../../src/js/domain/import/dates.js';
import { emptySources, ingestText } from '../../src/js/domain/import/ingest.js';
import { buildPlan, validatePlan } from '../../src/js/domain/import/plan.js';
import { calcYear } from '../../src/js/domain/ledger.js';
import { parseData } from '../../src/js/store/schema.js';
import { dataWith } from './helpers.js';

const file = (name) => readFileSync(new URL(`../fixtures/import/${name}`, import.meta.url), 'utf8');
const TODAY = '2026-11-13';

function load(...names) {
  const sources = emptySources();
  for (const name of names) {
    const result = ingestText(sources, name, file(name));
    assert.equal(result.ok, true, `${name}: ${result.message ?? ''}`);
  }
  return sources;
}

function kordata() {
  const data = dataWith();
  data.company.kor = true;
  return data;
}

const ALL = ['shopify-orders.csv', 'mollie-settlement.csv', 'shopify-payouts.csv', 'bunq.csv', 'google-ads.csv'];
const sum = (list, pick) => list.reduce((total, item) => total + pick(item), 0);

describe('csv reading', () => {
  test('quoted fields keep separators, quotes and line breaks', () => {
    const rows = parseCsv('a,b,c\n"x, y","say ""hi""","line1\nline2"\n');
    assert.deepEqual(rows, [['a', 'b', 'c'], ['x, y', 'say "hi"', 'line1\nline2']]);
  });
  test('semicolons, tabs, CRLF and a BOM are handled', () => {
    assert.deepEqual(parseCsv('﻿a;b;c\r\n1;2,5;3\r\n'), [['a', 'b', 'c'], ['1', '2,5', '3']]);
    assert.deepEqual(parseCsv('a\tb\tc\n1\t2\t3\n'), [['a', 'b', 'c'], ['1', '2', '3']]);
  });
  test('a title line before the header does not hide the delimiter', () => {
    const rows = parseCsv('Report\n"Nov 1 - Nov 2"\nDate,Type,Costs\n1,x,2\n2,y,3\n');
    assert.equal(rows[2].length, 3);
  });
  test('refuses non-text and huge input', () => {
    assert.throws(() => parseCsv(null), /gelezen/);
    assert.throws(() => parseCsv('x'.repeat(5_000_001)), /te groot/);
  });
});

describe('export amounts', () => {
  test('dot and comma notations', () => {
    assert.equal(parseExportAmount('39.90'), 3990);
    assert.equal(parseExportAmount('15,00'), 1500);
    assert.equal(parseExportAmount('-0,01'), -1);
    assert.equal(parseExportAmount('-€0.01'), -1);
    assert.equal(parseExportAmount('€1,234.56'), 123456);
    assert.equal(parseExportAmount('1.234,56'), 123456);
    assert.equal(parseExportAmount('1,234'), 123400);
    assert.equal(parseExportAmount('+5'), 500);
  });
  test('ambiguous or invalid text is refused, not guessed', () => {
    for (const bad of ['', '--', 'abc', '1.500', '1,2,3', '12.345,6,7', '1.2.3', '€', '1e5']) assert.ok(Number.isNaN(parseExportAmount(bad)), bad);
  });
  test('an empty cell counts as zero where an amount is optional', () => {
    assert.equal(parseOptionalAmount(''), 0);
    assert.equal(parseOptionalAmount(' -- '), 0);
    assert.ok(Number.isNaN(parseOptionalAmount('x')));
  });
  test('negative zero never appears', () => assert.ok(Object.is(parseExportAmount('-0.00'), 0)));
});

describe('export dates', () => {
  test('formats', () => {
    assert.equal(parseBankDate('2026-11-07'), '2026-11-07');
    assert.equal(parseBankDate('20261107'), '2026-11-07');
    assert.equal(parseBankDate('07-11-2026'), '2026-11-07');
    assert.equal(parseBankDate('31-02-2026'), '');
    assert.equal(parseEnglishDate('Nov 12, 2026'), '2026-11-12');
    assert.equal(parseEnglishDate('November 5, 2026'), '2026-11-05');
    assert.equal(parseEnglishDate('12 nov 2026'), '');
    assert.deepEqual(parseEnglishPeriod('November 5, 2026 - November 12, 2026'), { from: '2026-11-05', to: '2026-11-12' });
    assert.equal(daysBetween('2026-11-10', '2026-11-12'), 2);
    assert.equal(lastDayOfMonth('2026-02'), '2026-02-28');
  });
});

describe('reading the files', () => {
  test('every file is recognised and counted', () => {
    const s = load(...ALL);
    assert.equal(s.orders.length, 4); // #1002 has two product rows but is one order
    assert.equal(s.settlements.length, 1);
    assert.equal(s.settlements[0].payments.length, 2);
    assert.equal(s.settlements[0].fees.length, 1);
    assert.equal(s.settlements[0].total, 6102);
    assert.equal(s.payouts.length, 1);
    assert.equal(s.bank.length, 6);
    assert.equal(s.gads.days.length, 7);
    assert.equal(s.gads.payments.length, 4);
  });
  test('an order with two products is read once, with the total of the first row', () => {
    const s = load('shopify-orders.csv');
    const order = s.orders.find((o) => o.name === '#1002');
    assert.equal(order.total, 3990);
    assert.equal(order.method, 'Mollie - iDeal');
  });
  test('no names, addresses, e-mail addresses or account numbers are kept', () => {
    const s = load(...ALL, 'ing-prive.csv');
    const dump = JSON.stringify(s);
    for (const secret of ['Test Klant', 'klant@example', 'Teststraat', 'NL00TEST', 'NL00BUNQ', 'IE00TEST', 'test@example.test', '1234 AB']) {
      assert.ok(!dump.includes(secret), `leaked: ${secret}`);
    }
  });
  test('an ING-style semicolon file with Af/Bij is read with signed amounts', () => {
    const s = load('ing-prive.csv');
    assert.deepEqual(s.bank.map((l) => [l.date, l.amount]), [['2026-11-10', -4536], ['2026-11-08', -1210], ['2026-11-07', -1500]]);
  });
  test('unsupported or unknown files give a clear message and add nothing', () => {
    const s = emptySources();
    const r = ingestText(s, 'x.csv', 'Transaction Date,Payout Date,Fee,Net,Amount\n2026-01-01,2026-01-02,1,2,3\n');
    assert.equal(r.ok, false);
    assert.match(r.message, /transacties/);
    assert.equal(ingestText(s, 'y.csv', '').ok, false);
    assert.equal(ingestText(s, 'z.csv', 'foo,bar,baz\n1,2,3\n').ok, 'mapping');
    assert.equal(s.files.length, 0);
  });
  test('a bad row is reported and skipped, not guessed', () => {
    const s = emptySources();
    const r = ingestText(s, 'b.csv', '"Date","Interest Date","Amount","Account","Counterparty","Name","Description"\n"2026-11-07","2026-11-07","abc","A","B","C","D"\n"2026-11-08","2026-11-08","1,00","A","B","C","D"\n');
    assert.equal(r.ok, true);
    assert.equal(s.bank.length, 1);
    assert.equal(r.issues.length, 1);
  });
});

describe('check list', () => {
  const plan = () => buildPlan({ sources: load(...ALL), data: kordata(), today: TODAY });

  test('all four orders become sales, with their full total under the KOR', () => {
    const sales = plan().items.filter((i) => i.kind === 'order');
    assert.deepEqual(sales.map((i) => i.entry.amount), [2190, 3990, 2190, 2990]);
    assert.ok(sales.every((i) => i.entry.vatRate === 0 && i.defaults.include));
    assert.ok(sales.every((i) => i.entry.party === 'Webshopklant' && !('email' in i.entry)));
  });
  test('Mollie links both payments to orders, the withheld fees become one cost', () => {
    const p = plan();
    const mollie = p.checks.find((c) => c.id.startsWith('check:mollie'));
    assert.equal(mollie.level, 'ok');
    assert.match(mollie.detail, /2 van 2 betalingen gekoppeld/);
    const fee = p.items.find((i) => i.key.startsWith('mollie:fees'));
    assert.equal(fee.entry.amount, 78);
    assert.equal(fee.entry.cat, 'Bankkosten');
    assert.match(fee.entry.desc, /MOL-NL-R2026\.0000000001/);
  });
  test('the Mollie payout in the bank is matched, never booked', () => {
    const bank = plan().items.filter((i) => i.kind === 'bank');
    const payout = bank.find((i) => i.amount === 6102);
    assert.equal(payout.defaults.action, 'matched');
    assert.match(payout.defaults.note, /11111111\.2611\.01/);
    assert.equal(payout.fixed, true);
  });
  test('verification amounts and the private deposit', () => {
    const bank = plan().items.filter((i) => i.kind === 'bank');
    const by = (amount) => bank.filter((i) => i.amount === amount);
    assert.equal(by(-1)[0].defaults.action, 'neutral');
    assert.match(by(-1)[0].defaults.note, /Mollie/);
    for (const amount of [5, 4, 7]) assert.equal(by(amount)[0].defaults.action, 'neutral');
    assert.equal(by(1500)[0].defaults.action, 'open'); // unknown credit: never assumed to be revenue
    assert.ok(!by(1500)[0].actions.includes('expense'));
  });
  test('the Collective debit needs a choice between business and private', () => {
    const p = plan();
    const purchase = p.items.find((i) => i.key.endsWith(':adj'));
    assert.equal(purchase.entry.amount, 4536);
    assert.equal(purchase.entry.cat, 'Inkoop en materiaal');
    assert.equal(purchase.needsSource, true);
    assert.equal(purchase.defaults.source, '');
    assert.equal(validatePlan(p, {}).filter((m) => m.includes('Collective')).length, 1);
  });
  test('Google Ads: November is not booked yet, the four payments are separate items', () => {
    const p = plan();
    assert.ok(!p.items.some((i) => i.key.startsWith('gads:cost')));
    assert.match(p.checks.find((c) => c.id === 'check:gads:2026-11').detail, /nog niet afgelopen|niet de hele maand/);
    assert.equal(p.items.filter((i) => i.kind === 'adpay').length, 4);
    assert.equal(sum(p.items.filter((i) => i.kind === 'adpay'), (i) => i.amount), 5515);
  });
  test('a complete month in the report is booked as one cost, net of credits', () => {
    const sources = load('google-ads.csv');
    sources.gads.period = { from: '2026-10-01', to: '2026-12-31' };
    sources.gads.days = [
      { date: '2026-10-02', net: 1000 },
      { date: '2026-10-20', net: 550 },
      { date: '2026-10-21', net: -50 },
    ];
    const p = buildPlan({ sources, data: kordata(), today: TODAY });
    const cost = p.items.find((i) => i.key === 'gads:cost:2026-10');
    assert.equal(cost.entry.amount, 1500);
    assert.equal(cost.entry.date, '2026-10-31');
    assert.equal(cost.entry.foreign, true);
    assert.equal(cost.entry.cat, 'Marketing');
  });
  test('non-KOR: tax in an order is split off, and a strange tax amount is flagged', () => {
    const sources = load('shopify-orders.csv');
    sources.orders[0].taxes = 363; // #1001: 21% of 21.90 gross is 3.80, so 3.63 does not fit
    sources.orders[2].taxes = 380; // #1003 is also 21.90
    const p = buildPlan({ sources, data: dataWith(), today: TODAY });
    const sales = p.items.filter((i) => i.kind === 'order');
    const strange = sales.find((i) => i.entry.amount === 2190 - 363);
    assert.ok(strange.warnings.some((w) => /21% of 9%/.test(w)));
    const ok = sales.find((i) => i.entry.amount === 2190 - 380);
    assert.equal(ok.entry.vatRate, 21);
    assert.equal(ok.warnings.length, 0);
  });
  test('cancelled, unpaid and refunded orders are not booked by default', () => {
    const sources = load('shopify-orders.csv');
    sources.orders[0].cancelled = true;
    sources.orders[1].status = 'pending';
    sources.orders[2].status = 'refunded';
    sources.orders[3].refunded = 500;
    const p = buildPlan({ sources, data: kordata(), today: TODAY });
    assert.equal(p.ignored.length, 1);
    const sales = p.items.filter((i) => i.kind === 'order');
    assert.equal(sales.length, 3);
    assert.deepEqual(sales.map((i) => i.defaults.include).sort(), [false, false, true]);
    assert.ok(sales.some((i) => i.warnings.some((w) => /creditnota/.test(w))));
  });
  test('a Mollie payment without an order is flagged and creates no revenue', () => {
    const sources = load('mollie-settlement.csv', 'bunq.csv');
    const p = buildPlan({ sources, data: kordata(), today: TODAY });
    const check = p.checks.find((c) => c.id.startsWith('check:mollie'));
    assert.equal(check.level, 'warn');
    assert.equal(check.warnings.filter((w) => /Geen Shopify-bestelling/.test(w)).length, 2);
    assert.equal(p.items.filter((i) => i.kind === 'order').length, 0);
  });
  test('a mismatching amount between Mollie and the order is flagged', () => {
    const sources = load('shopify-orders.csv', 'mollie-settlement.csv');
    sources.orders.find((o) => o.name === '#1001').total = 2000;
    const check = buildPlan({ sources, data: kordata(), today: TODAY }).checks.find((c) => c.id.startsWith('check:mollie'));
    assert.ok(check.warnings.some((w) => /Betaling .* bestelling #1001/.test(w)));
  });
  test('a bank line with the Mollie reference but another amount is not matched', () => {
    const sources = load('mollie-settlement.csv', 'bunq.csv');
    sources.bank.find((l) => l.amount === 6102).amount = 6000;
    const bank = buildPlan({ sources, data: kordata(), today: TODAY }).items.filter((i) => i.kind === 'bank');
    const line = bank.find((i) => i.amount === 6000);
    assert.equal(line.defaults.action, 'open');
    assert.ok(line.warnings.some((w) => /wijkt af/.test(w)));
  });
  test('a private bank file only confirms who paid; its lines are never listed or stored', () => {
    const sources = load('shopify-payouts.csv', 'ing-prive.csv');
    sources.bankFiles[0].role = 'private';
    const p = buildPlan({ sources, data: kordata(), today: TODAY });
    assert.equal(p.items.filter((i) => i.kind === 'bank').length, 0);
    assert.equal(p.privateIgnored, 3);
    assert.equal(p.items.find((i) => i.key.endsWith(':adj')).defaults.source, 'private');
  });
  test('the same file as a business account makes the supplier debit business-paid by default', () => {
    const sources = load('shopify-payouts.csv', 'ing-prive.csv');
    const p = buildPlan({ sources, data: kordata(), today: TODAY });
    assert.equal(p.items.find((i) => i.key.endsWith(':adj')).defaults.source, 'business');
    assert.equal(p.items.find((i) => i.kind === 'bank' && i.amount === -4536).defaults.action, 'matched');
  });
  test('a payout that does not add up is flagged', () => {
    const sources = load('shopify-payouts.csv');
    sources.payouts[0].total = -4000;
    const check = buildPlan({ sources, data: kordata(), today: TODAY }).checks[0];
    assert.equal(check.level, 'warn');
    assert.ok(check.warnings.some((w) => /tellen niet op/.test(w)));
  });
  test('a positive payout: fees are a cost, charges only checked, refunds flagged', () => {
    const sources = emptySources();
    ingestText(sources, 'p.csv', 'Payout Date,Status,Charges,Refunds,Adjustments,Marketplace Sales Tax,Advances,Reserved Funds,Fees,Retried Amount,Total,Currency,Bank Reference\n2026-11-20,paid,100.00,-10.00,0.00,0.00,0.00,0.00,-3.50,0.00,86.50,EUR,REF123\n2026-11-25,in_transit,5.00,0.00,0.00,0.00,0.00,0.00,0.00,0.00,5.00,EUR,\n');
    const p = buildPlan({ sources, data: kordata(), today: '2026-11-30' });
    const fee = p.items.find((i) => i.key.endsWith(':fees'));
    assert.equal(fee.entry.amount, 350);
    assert.ok(!p.items.some((i) => i.kind === 'order'));
    assert.ok(p.checks[0].warnings.some((w) => /Terugbetalingen/.test(w)));
    assert.equal(p.checks[0].warnings.some((w) => /tellen niet op/.test(w)), false);
    assert.equal(p.ignored.length, 1); // the one still in transit
  });
  test('user rules decide a bank line, but an expense rule never turns a credit into a cost', () => {
    const data = kordata();
    data.importRules.push({ id: 'r1', match: 'google ireland', action: 'private', cat: 'Overig', party: '' });
    data.importRules.push({ id: 'r2', match: 'testshop', action: 'expense', cat: 'Marketing', party: 'Testshop' });
    const bank = buildPlan({ sources: load('bunq.csv'), data, today: TODAY }).items.filter((i) => i.kind === 'bank');
    assert.equal(bank.find((i) => i.amount === 5).defaults.action, 'private');
    assert.equal(bank.find((i) => i.amount === 6102).defaults.action, 'open');
    assert.match(bank.find((i) => i.amount === 6102).warnings[0], /bijschrijving/);
  });
});

describe('booking the selection', () => {
  function chooseAll(plan, source) {
    const decisions = {};
    for (const item of plan.items) if (item.needsSource) decisions[item.id] = { source };
    return decisions;
  }

  test('revenue equals the orders and nothing else, however many files are imported', () => {
    const data = kordata();
    const plan = buildPlan({ sources: load(...ALL), data, today: TODAY });
    const created = applyPlan(data, plan, chooseAll(plan, 'private'));
    const income = data.entries.filter((e) => e.type === 'inc');
    assert.equal(income.length, 4);
    assert.equal(sum(income, (e) => e.amount), 2190 + 3990 + 2190 + 2990);
    assert.equal(created.inc, 4);
    const year = calcYear(data, 2026, { kor: true });
    assert.equal(year.turnover, 11360);
  });
  test('costs: Mollie fees and the Collective debit; private payments become private deposits', () => {
    const data = kordata();
    const plan = buildPlan({ sources: load(...ALL), data, today: TODAY });
    applyPlan(data, plan, chooseAll(plan, 'private'));
    const year = calcYear(data, 2026, { kor: true });
    assert.equal(year.costs, 78 + 4536);
    const deposits = data.entries.filter((e) => e.type === 'prv');
    assert.equal(sum(deposits, (e) => e.amount), 4536 + 5515);
    assert.ok(deposits.every((e) => e.dir === 'in' && e.natura === true));
    assert.equal(year.profit, 11360 - 78 - 4536);
  });
  test('private movements never touch turnover, costs, profit or btw', () => {
    const data = kordata();
    data.entries.push({ id: 'p1', type: 'prv', date: '2026-11-07', party: '', desc: 'Storting', amount: 1500, dir: 'in', natura: false, createdAt: 1, x: {} });
    const year = calcYear(data, 2026, { kor: true });
    assert.equal(year.turnover, 0);
    assert.equal(year.costs, 0);
    assert.equal(year.profit, 0);
    assert.equal(year.vatOut, 0);
  });
  test('importing the same files again books nothing twice', () => {
    const data = kordata();
    const first = buildPlan({ sources: load(...ALL), data, today: TODAY });
    applyPlan(data, first, chooseAll(first, 'private'));
    const snapshot = JSON.stringify(data);
    const again = buildPlan({ sources: load(...ALL), data, today: TODAY });
    // Every bank line is kept (an undecided one as "open"), so nothing comes back.
    assert.deepEqual(again.items, []);
    assert.ok(again.knownCount >= 10);
    const created = applyPlan(data, again, {}); // nothing is selected, so nothing is booked
    assert.deepEqual(created, { inc: 0, exp: 0, prv: 0, bank: 0, receipts: 0 });
    assert.equal(JSON.stringify(data), snapshot);
  });
  test('orders imported earlier still link to a Mollie settlement imported later', () => {
    const data = kordata();
    const first = buildPlan({ sources: load('shopify-orders.csv'), data, today: TODAY });
    applyPlan(data, first, {});
    const later = buildPlan({ sources: load('mollie-settlement.csv'), data, today: TODAY });
    const check = later.checks.find((c) => c.id.startsWith('check:mollie'));
    assert.match(check.detail, /2 van 2 betalingen gekoppeld/);
    assert.equal(check.warnings.filter((w) => /Geen Shopify-bestelling/.test(w)).length, 0);
  });
  test('bank lines get a status and carry no account numbers', () => {
    const data = kordata();
    const plan = buildPlan({ sources: load(...ALL), data, today: TODAY });
    applyPlan(data, plan, chooseAll(plan, 'business'));
    const byStatus = (status) => data.bankLines.filter((l) => l.status === status);
    assert.equal(byStatus('other').length, 1 + 4 + 4); // the Mollie payout, the four business-paid Google payments, Mollie verification and three Google amounts
    assert.ok(data.bankLines.every((l) => ['open', 'linked', 'other', 'private'].includes(l.status)));
    assert.ok(!JSON.stringify(data.bankLines).includes('NL00'));
    assert.ok(data.bankLines.every((l) => l.desc.length <= 120 && l.note.length <= 120));
  });
  test('undecided lines are kept as "open" and do not come back next time', () => {
    const data = kordata();
    const plan = buildPlan({ sources: load('bunq.csv'), data, today: TODAY });
    applyPlan(data, plan, {});
    const line = data.bankLines.find((l) => l.amount === 1500);
    assert.equal(line.status, 'open');
    assert.deepEqual(line.entryIds, []);
    const again = buildPlan({ sources: load('bunq.csv'), data, today: TODAY });
    assert.deepEqual(again.items.filter((i) => i.kind === 'bank'), []);
  });
  test('a line chosen "niet bewaren" is not stored and comes back next time', () => {
    const data = kordata();
    const plan = buildPlan({ sources: load('bunq.csv'), data, today: TODAY });
    const item = plan.items.find((i) => i.amount === 1500);
    applyPlan(data, plan, { [item.id]: { action: 'drop', include: false } });
    assert.ok(!data.bankLines.some((l) => l.amount === 1500));
    const again = buildPlan({ sources: load('bunq.csv'), data, today: TODAY });
    assert.deepEqual(again.items.filter((i) => i.kind === 'bank').map((i) => i.amount), [1500]);
  });
  test('a bank line chosen as a private deposit or as a cost is stored with a source key', () => {
    const data = kordata();
    const plan = buildPlan({ sources: load('bunq.csv'), data, today: TODAY });
    const deposit = plan.items.find((i) => i.amount === 1500);
    applyPlan(data, plan, { [deposit.id]: { include: true, action: 'private' } });
    const prv = data.entries.find((e) => e.type === 'prv');
    assert.equal(prv.dir, 'in');
    assert.equal(prv.natura, false);
    assert.equal(prv.amount, 1500);
    assert.ok(prv.src.endsWith(':prv'));
    const privateLine = data.bankLines.find((l) => l.amount === 1500);
    assert.equal(privateLine.status, 'private');
    assert.deepEqual(privateLine.entryIds, [prv.id]);

    const debit = { ...deposit, id: 'x', key: 'bank:x:debit', amount: -2500, line: { ...deposit.line, key: 'bank:x:debit', amount: -2500, name: 'Leverancier', desc: 'Factuur 7' } };
    applyPlan(data, { items: [debit] }, { x: { include: true, action: 'expense', cat: 'Marketing' } });
    const cost = data.entries.find((e) => e.type === 'exp');
    assert.equal(cost.amount, 2500);
    assert.equal(cost.cat, 'Marketing');
    assert.equal(cost.party, 'Leverancier');
    const costLine = data.bankLines.find((l) => l.amount === -2500);
    assert.equal(costLine.status, 'linked');
    assert.deepEqual(costLine.entryIds, [cost.id]);
    assert.equal(costLine.name, 'Leverancier');
  });
  test('sales get invoice numbers in date order when automatic numbering is on', () => {
    const data = kordata();
    data.company.autoNumber = true;
    const plan = buildPlan({ sources: load('shopify-orders.csv'), data, today: TODAY });
    applyPlan(data, plan, {});
    const byDate = [...data.entries].sort((a, b) => (a.date < b.date ? -1 : 1));
    assert.deepEqual(byDate.map((e) => e.number), ['2026-0001', '2026-0002', '2026-0003', '2026-0004']);
  });
  test('webshop module: the shipping country becomes the region of the sale', () => {
    const data = kordata();
    data.company.modules.webshop = true;
    const sources = load('shopify-orders.csv');
    sources.orders[0].country = 'DE';
    const plan = buildPlan({ sources, data, today: TODAY });
    applyPlan(data, plan, {});
    const regions = data.entries.map((e) => e.x.region).sort();
    assert.deepEqual(regions, ['EU', 'NL', 'NL', 'NL']);
  });
  test('everything that was booked survives validation and a save/load round trip', () => {
    const data = kordata();
    const plan = buildPlan({ sources: load(...ALL), data, today: TODAY });
    applyPlan(data, plan, chooseAll(plan, 'private'));
    const copy = parseData(JSON.parse(JSON.stringify(data)));
    assert.deepEqual(copy.entries, data.entries);
    assert.deepEqual(copy.bankLines, data.bankLines);
  });
  test('validation asks for a choice before booking anything that needs one', () => {
    const plan = buildPlan({ sources: load(...ALL), data: kordata(), today: TODAY });
    const problems = validatePlan(plan, {});
    assert.equal(problems.length, 5); // the Collective debit and four Google payments
    assert.equal(validatePlan(plan, chooseAll(plan, 'private')).length, 0);
    const unchecked = {};
    for (const item of plan.items) if (item.needsSource) unchecked[item.id] = { include: false };
    assert.equal(validatePlan(plan, unchecked).length, 0);
  });
});
