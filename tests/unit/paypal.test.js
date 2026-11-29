import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, test } from 'node:test';
import { applyPlan } from '../../src/js/domain/import/apply.js';
import { parseCsv } from '../../src/js/domain/import/csv-parse.js';
import { emptySources, ingestBankLines, ingestText } from '../../src/js/domain/import/ingest.js';
import { parsePaypalTransactions } from '../../src/js/domain/import/paypal.js';
import { buildPlan } from '../../src/js/domain/import/plan.js';
import { calcYear } from '../../src/js/domain/ledger.js';
import { dataWith } from './helpers.js';

const file = (name) => readFileSync(new URL(`../fixtures/import/${name}`, import.meta.url), 'utf8');
const TODAY = '2026-11-13';

function kordata() {
  const data = dataWith();
  data.company.kor = true;
  return data;
}

/** Orders and the PayPal file; the first order carries the PayPal transaction reference like Shopify writes it. */
function load({ withOrders = true } = {}) {
  const sources = emptySources();
  if (withOrders) {
    assert.equal(ingestText(sources, 'shopify-orders.csv', file('shopify-orders.csv')).ok, true);
    sources.orders.find((o) => o.name === '#1004').reference = 'TXNPAYPAL0001';
  }
  const result = ingestText(sources, 'paypal-transactions.csv', file('paypal-transactions.csv'));
  assert.equal(result.ok, true, result.message);
  return { sources, result };
}

const costOf = (plan, key) => plan.items.find((i) => i.key === key);
const checkOf = (plan) => plan.checks.find((c) => c.id === 'check:paypal');

describe('PayPal transaction export', () => {
  test('only customer payments, refunds to customers and withdrawals are read', () => {
    const parsed = parsePaypalTransactions(parseCsv(file('paypal-transactions.csv')));
    assert.deepEqual(parsed.payments.map((p) => [p.ref, p.date, p.gross, p.fee, p.net]), [
      ['TXNPAYPAL0001', '2026-11-11', 2990, -140, 2850],
      ['TXNPAYPAL0002', '2026-11-10', 2190, -120, 2070],
      ['TXNPAYPAL0003', '2026-11-12', 7777, -200, 7577],
    ]);
    assert.deepEqual(parsed.refunds, [{ ref: 'TXNPAYPAL0005', date: '2026-11-12', amount: 2190, original: 'TXNPAYPAL0002' }]);
    assert.deepEqual(parsed.withdrawals, [{ ref: 'TXNPAYPAL0004', date: '2026-11-13', amount: 4920 }]);
    assert.equal(parsed.ignored, 4); // two private payments, a top-up from the bank and a refund received
    assert.deepEqual(parsed.period, { from: '2026-11-03', to: '2026-11-13' });
    assert.equal(parsed.issues.length, 1);
    assert.match(parsed.issues[0], /nog niet voltooid/);
  });

  test('names, e-mail addresses, addresses and phone numbers are never copied out of the file', () => {
    const parsed = parsePaypalTransactions(parseCsv(file('paypal-transactions.csv')));
    const text = JSON.stringify(parsed);
    for (const secret of ['Test Klant', 'example.test', 'Teststraat', '1234 AB', '0600000000', 'Testwinkel', 'Test Abonnement']) {
      assert.ok(!text.includes(secret), secret);
    }
  });

  test('the file is recognised by its columns, in Dutch and in English', () => {
    const { result } = load({ withOrders: false });
    assert.equal(result.kind, 'paypal');
    assert.equal(result.label, 'PayPal-transacties');
    assert.match(result.summary, /3 klantbetalingen, 1 opname; 4 andere regels genegeerd/);

    const english = ['Date,Time,TimeZone,Name,Type,Status,Currency,Gross,Fee,Net,Transaction ID', '11/11/2026,15:54:40,CET,x,Express Checkout Payment,Completed,EUR,"29,90","-1,40","28,50",TXNENGLISH1'].join('\n');
    const sources = emptySources();
    const read = ingestText(sources, 'en.csv', english);
    assert.equal(read.ok, true);
    assert.equal(read.kind, 'paypal');
    assert.equal(sources.paypal.payments[0].net, 2850);
  });

  test('a row whose gross, fee and net do not add up is skipped with a message', () => {
    const rows = parseCsv('Datum,Type,Status,Valuta,Bruto,Kosten,Net,Transactiereferentie\n11-11-2026,Betaling,Voltooid,EUR,"10,00","-1,00","8,00",TXNBAD0001\n');
    const parsed = parsePaypalTransactions(rows);
    assert.equal(parsed.payments.length, 0);
    assert.match(parsed.issues[0], /kloppen niet/);
  });

  test('reading the same file twice does not double anything', () => {
    const { sources } = load({ withOrders: false });
    ingestText(sources, 'paypal-transactions.csv', file('paypal-transactions.csv'));
    assert.equal(sources.paypal.payments.length, 3);
    assert.equal(sources.paypal.withdrawals.length, 1);
    assert.equal(Object.keys(sources.paypal.ignored).length, 1);
  });
});

describe('PayPal in the check list', () => {
  test('payments are linked by reference, or by amount and day when that is shown as something to check', () => {
    const { sources } = load();
    const plan = buildPlan({ sources, data: kordata(), today: TODAY });
    const check = checkOf(plan);
    assert.match(check.detail, /3 klantbetalingen, 2 gekoppeld aan een bestelling/);
    assert.equal(check.level, 'warn');
    assert.equal(check.warnings.filter((w) => /op bedrag en datum, niet op referentie/.test(w)).length, 1);
    assert.ok(check.warnings.some((w) => /#1003/.test(w) && /2026-11-10/.test(w)));
    assert.equal(check.warnings.filter((w) => /Geen Shopify-bestelling gevonden/.test(w) && /77,77/.test(w)).length, 1);
    assert.equal(check.warnings.filter((w) => /Terugbetaling aan een klant/.test(w)).length, 1);
  });

  test('every fee becomes one cost of PayPal; the payment itself creates no revenue', () => {
    const { sources } = load();
    const data = kordata();
    const plan = buildPlan({ sources, data, today: TODAY });
    assert.equal(costOf(plan, 'paypal:fee:TXNPAYPAL0001').amount, 140);
    assert.equal(costOf(plan, 'paypal:fee:TXNPAYPAL0002').amount, 120);
    assert.equal(costOf(plan, 'paypal:fee:TXNPAYPAL0003').amount, 200);
    assert.equal(plan.items.filter((i) => i.key.startsWith('paypal:')).length, 3);
    const entry = costOf(plan, 'paypal:fee:TXNPAYPAL0001').entry;
    assert.deepEqual([entry.type, entry.party, entry.cat, entry.vatRate], ['exp', 'PayPal', 'Bankkosten', 0]);

    const before = plan.items.filter((i) => i.kind === 'order').length;
    applyPlan(data, plan, {});
    assert.equal(data.entries.filter((e) => e.type === 'inc').length, before); // only the Shopify orders
    assert.equal(calcYear(data, 2026, { kor: true }).costs, 140 + 120 + 200);
  });

  test('without the orders a payment is flagged and still creates no revenue', () => {
    const { sources } = load({ withOrders: false });
    const data = kordata();
    const plan = buildPlan({ sources, data, today: TODAY });
    assert.equal(checkOf(plan).warnings.filter((w) => /Geen Shopify-bestelling gevonden/.test(w)).length, 3);
    applyPlan(data, plan, {});
    assert.equal(data.entries.filter((e) => e.type === 'inc').length, 0);
  });

  test('orders imported earlier are still found when the PayPal file comes later', () => {
    const data = kordata();
    const orders = emptySources();
    ingestText(orders, 'shopify-orders.csv', file('shopify-orders.csv'));
    orders.orders.find((o) => o.name === '#1004').reference = 'TXNPAYPAL0001';
    applyPlan(data, buildPlan({ sources: orders, data, today: TODAY }), {});
    const { sources } = load({ withOrders: false });
    const check = checkOf(buildPlan({ sources, data, today: TODAY }));
    assert.match(check.detail, /3 klantbetalingen, 2 gekoppeld aan een bestelling/);
  });

  test('two equal payments are not both tied to the same order', () => {
    const sources = emptySources();
    ingestText(sources, 'shopify-orders.csv', file('shopify-orders.csv'));
    const twin = { ref: 'TXNTWIN0001', date: '2026-11-10', gross: 2190, fee: -120, net: 2070 };
    sources.paypal.payments.push(twin, { ...twin, ref: 'TXNTWIN0002' });
    const check = checkOf(buildPlan({ sources, data: kordata(), today: TODAY }));
    assert.match(check.detail, /2 klantbetalingen, 1 gekoppeld/);
  });

  test('a withdrawal is found on the business bank account and then needs no booking', () => {
    const { sources } = load();
    ingestBankLines(sources, 'bunq.csv', [{ key: 'bank:test:paypal-opname', date: '2026-11-14', amount: 4920, name: 'PayPal Europe S.a.r.l.', desc: 'uitbetaling' }]);
    const plan = buildPlan({ sources, data: kordata(), today: TODAY });
    const line = plan.items.find((i) => i.key === 'bank:test:paypal-opname');
    assert.equal(line.defaults.action, 'matched');
    assert.match(line.defaults.note, /PayPal-opname van 2026-11-13/);
    assert.match(checkOf(plan).detail, /1 opname, 1 teruggevonden/);
  });

  test('a PayPal amount that is not on the bank is not matched to another bank line', () => {
    const { sources } = load();
    ingestBankLines(sources, 'bunq.csv', [
      { key: 'bank:test:other-amount', date: '2026-11-14', amount: 4921, name: 'PayPal Europe S.a.r.l.', desc: 'uitbetaling' },
      { key: 'bank:test:other-name', date: '2026-11-14', amount: 4920, name: 'Iemand anders', desc: 'uitbetaling' },
    ]);
    const plan = buildPlan({ sources, data: kordata(), today: TODAY });
    for (const key of ['bank:test:other-amount', 'bank:test:other-name']) assert.notEqual(plan.items.find((i) => i.key === key).defaults.action, 'matched');
    assert.match(checkOf(plan).detail, /1 opname, 0 teruggevonden/);
  });

  test('importing the PayPal file again books nothing twice', () => {
    const data = kordata();
    const first = buildPlan({ sources: load().sources, data, today: TODAY });
    applyPlan(data, first, {});
    const snapshot = JSON.stringify(data);
    const again = buildPlan({ sources: load().sources, data, today: TODAY });
    assert.deepEqual(again.items, []);
    assert.deepEqual(applyPlan(data, again, {}), { inc: 0, exp: 0, prv: 0, bank: 0, receipts: 0 });
    assert.equal(JSON.stringify(data), snapshot);
  });
});
