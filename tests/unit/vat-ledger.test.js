import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { quarterPayable, calcYear, isOverdue, openInvoices } from '../../src/js/domain/ledger.js';
import { nextNumber } from '../../src/js/domain/numbering.js';
import { expenseAmounts, saleAmounts } from '../../src/js/domain/vat.js';
import { webshop } from '../../src/js/modules/webshop/index.js';
import { dataWith, expense, sale } from './helpers.js';

describe('sale amounts', () => {
  test('21% on a net amount', () => assert.deepEqual(saleAmounts(sale({ amount: 1000 }), false), { rate: 21, net: 1000, vat: 210, gross: 1210 }));
  test('the KOR charges no btw', () => assert.deepEqual(saleAmounts(sale({ amount: 1000 }), true), { rate: 0, net: 1000, vat: 0, gross: 1000 }));
  test('a credit note is negative', () => assert.equal(saleAmounts(sale({ amount: -1000 }), false).gross, -1210));
});

describe('expense amounts', () => {
  test('fully business, 21%', () => {
    const a = expenseAmounts(expense({ amount: 12100 }), false);
    assert.equal(a.vatTotal, 2100);
    assert.equal(a.vatDeductible, 2100);
    assert.equal(a.cost, 10000);
    assert.equal(a.net, 10000);
  });
  test('half business', () => {
    const a = expenseAmounts(expense({ amount: 12100, bizPct: 50 }), false);
    assert.equal(a.businessGross, 6050);
    assert.equal(a.vatDeductible, 1050);
    assert.equal(a.cost, 5000);
  });
  test('rounding is per document and cost + deductible btw equals the business share', () => {
    const a = expenseAmounts(expense({ amount: 1001, bizPct: 50 }), false);
    assert.equal(a.vatTotal, 174);
    assert.equal(a.businessGross, 501);
    assert.equal(a.vatDeductible, 87);
    assert.equal(a.cost, 414);
    assert.equal(a.cost + a.vatDeductible, a.businessGross);
  });
  test('under the KOR the whole business share is cost', () => {
    const a = expenseAmounts(expense({ amount: 12100, bizPct: 100 }), true);
    assert.equal(a.vatDeductible, 0);
    assert.equal(a.cost, 12100);
  });
});

describe('calcYear', () => {
  const data = dataWith({
    entries: [
      sale({ date: '2026-01-15', amount: 100_00 }),
      sale({ date: '2026-04-02', amount: 50_00, vatRate: 9 }),
      sale({ date: '2026-05-02', amount: 20_00, vatRate: 0 }),
      sale({ date: '2025-12-31', amount: 999_00 }),
      expense({ date: '2026-02-01', amount: 121_00, cat: 'Software en abonnementen' }),
      expense({ date: '2026-05-20', amount: 60_50, bizPct: 50, cat: 'Overig' }),
    ],
  });

  test('totals for one year only', () => {
    const r = calcYear(data, 2026, { kor: false });
    assert.equal(r.turnover, 170_00);
    assert.equal(r.vatOut, 21_00 + 4_50);
    assert.equal(r.vatIn, 21_00 + 5_25);
    assert.equal(r.costs, 100_00 + 25_00);
    assert.equal(r.profit, 170_00 - 125_00);
    assert.equal(r.inc.length, 3);
    assert.equal(r.exp.length, 2);
  });
  test('btw per quarter', () => {
    const r = calcYear(data, 2026, { kor: false });
    assert.deepEqual(r.quarters[0], { o21: 100_00, v21: 21_00, o9: 0, v9: 0, o0: 0, vin: 21_00 });
    assert.deepEqual(r.quarters[1], { o21: 0, v21: 0, o9: 50_00, v9: 4_50, o0: 20_00, vin: 5_25 });
    assert.equal(quarterPayable(r.quarters[0]), 0);
    assert.equal(quarterPayable(r.quarters[1]), 4_50 - 5_25);
  });
  test('quarter payables add up to the year', () => {
    const r = calcYear(data, 2026, { kor: false });
    const sum = r.quarters.reduce((t, q) => t + quarterPayable(q), 0);
    assert.equal(sum, r.vatOut - r.vatIn);
  });
  test('monthly turnover and categories', () => {
    const r = calcYear(data, 2026, { kor: false });
    assert.equal(r.monthlyTurnover[0], 100_00);
    assert.equal(r.monthlyTurnover[3], 50_00);
    assert.equal(r.categories['Software en abonnementen'], 100_00);
  });
  test('under the KOR all turnover is without btw and no btw is deducted', () => {
    const r = calcYear(data, 2026, { kor: true });
    assert.equal(r.vatOut, 0);
    assert.equal(r.vatIn, 0);
    assert.equal(r.quarters[0].o0, 100_00);
    assert.equal(r.costs, 121_00 + 30_25);
  });
  test('module extra costs are added', () => {
    const withFee = dataWith({ entries: [sale({ date: '2026-06-01', amount: 100_00, x: { fee: 3_50, region: 'NL' } })] });
    const r = calcYear(withFee, 2026, { kor: false, extraCosts: webshop.extraCosts });
    assert.equal(r.costs, 3_50);
    assert.equal(r.categories.Transactiekosten, 3_50);
  });
});

describe('open invoices and numbering', () => {
  test('overdue only when open and past due', () => {
    assert.ok(isOverdue(sale({ due: '2026-03-01' }), '2026-03-02'));
    assert.ok(!isOverdue(sale({ due: '2026-03-02' }), '2026-03-02'));
    assert.ok(!isOverdue(sale({ due: '2026-03-01', status: 'paid' }), '2026-03-02'));
    assert.ok(!isOverdue(sale({ due: '' }), '2026-03-02'));
  });
  test('openInvoices', () => {
    const data = dataWith({ entries: [sale(), sale({ status: 'paid' }), expense()] });
    assert.equal(openInvoices(data).length, 1);
  });
  test('next number is one above the highest of the year', () => {
    const entries = [sale({ number: '2026-0003' }), sale({ number: '2026-0001' }), sale({ number: '2025-0099' }), sale({ number: 'handmatig' })];
    assert.equal(nextNumber(entries, 2026), '2026-0004');
    assert.equal(nextNumber(entries, 2027), '2027-0001');
    assert.equal(nextNumber([], 2026), '2026-0001');
  });
});
