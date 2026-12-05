import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { calcYear } from '../../src/js/domain/ledger.js';
import { balanceAt, bankControl, paidOn, periodsOf, profitAndLoss, profitAndLossReport } from '../../src/js/domain/reports.js';
import { extraCostsOf } from '../../src/js/modules/registry.js';
import { migrate, parseData } from '../../src/js/store/schema.js';
import { dataWith, expense, id, sale } from './helpers.js';

const prv = (o = {}) => ({ id: id(), type: 'prv', date: '2026-03-12', party: '', desc: 'Privé', amount: 50_00, dir: 'in', natura: false, createdAt: 1, x: {}, ...o });
const opts = { kor: false };

describe('periods', () => {
  test('twelve months with the right last day', () => {
    const p = periodsOf(2028, 'month');
    assert.equal(p.length, 12);
    assert.deepEqual([p[1].from, p[1].to], ['2028-02-01', '2028-02-29']);
    assert.equal(periodsOf(2026, 'month')[1].to, '2026-02-28');
  });
  test('four quarters', () => {
    const p = periodsOf(2026, 'quarter');
    assert.deepEqual([p[0].from, p[0].to, p[3].from, p[3].to], ['2026-01-01', '2026-03-31', '2026-10-01', '2026-12-31']);
  });
  test('three years ending with the chosen year', () => assert.deepEqual(periodsOf(2026, 'year').map((x) => x.id), ['2024', '2025', '2026']));
});

describe('profit and loss', () => {
  const data = dataWith({
    entries: [
      sale({ date: '2026-01-15', amount: 1000_00 }),
      sale({ date: '2026-02-20', amount: 500_00, vatRate: 9 }),
      expense({ date: '2026-01-31', amount: 121_00, cat: 'Marketing' }),
      expense({ date: '2026-02-05', amount: 60_50, cat: 'Marketing', bizPct: 50 }),
      expense({ date: '2026-02-06', amount: 242_00, cat: 'Apparatuur' }),
      sale({ date: '2025-12-31', amount: 999_00 }),
    ],
  });

  test('a whole year equals calcYear (turnover, costs, profit, categories)', () => {
    const year = profitAndLoss(data, '2026-01-01', '2026-12-31', opts);
    const old = calcYear(data, 2026, opts);
    assert.equal(year.turnover, old.turnover);
    assert.equal(year.costs, old.costs);
    assert.equal(year.profit, old.profit);
    assert.deepEqual({ ...year.categories }, { ...old.categories });
  });

  test('period boundaries are inclusive', () => {
    assert.equal(profitAndLoss(data, '2026-01-01', '2026-01-31', opts).turnover, 1000_00);
    assert.equal(profitAndLoss(data, '2025-12-31', '2025-12-31', opts).turnover, 999_00);
  });

  test('the columns add up to the total column', () => {
    const report = profitAndLossReport(data, periodsOf(2026, 'month'), opts, { withTotal: true });
    assert.equal(report.columns.reduce((s, c) => s + c.turnover, 0), report.total.turnover);
    assert.equal(report.columns.reduce((s, c) => s + c.profit, 0), report.total.profit);
    for (const row of report.rows) assert.equal(row.amounts.reduce((s, a) => s + a, 0), row.total, row.cat);
  });

  test('cost rows are sorted largest first', () => {
    const report = profitAndLossReport(data, periodsOf(2026, 'quarter'), opts);
    assert.deepEqual(report.rows.map((r) => r.cat), ['Apparatuur', 'Marketing']);
  });

  test('module costs (webshop fee) appear as a category', () => {
    const shop = dataWith({ entries: [sale({ date: '2026-03-01', amount: 100_00, x: { fee: 3_00 } })] });
    shop.company.modules.webshop = true;
    const r = profitAndLoss(shop, '2026-01-01', '2026-12-31', { kor: false, extraCosts: (e) => extraCostsOf(shop, e) });
    assert.equal(r.categories.Transactiekosten, 3_00);
    assert.equal(r.profit, 97_00);
  });
});

describe('balance sheet', () => {
  const noExtra = { kor: false };

  test('empty data balances at zero', () => {
    const b = balanceAt(dataWith(), '2026-12-31', noExtra);
    assert.equal(b.assets.total, 0);
    assert.equal(b.balanced, true);
  });

  test('a date before the opening balance has no balance', () => {
    const data = dataWith({ opening: { date: '2026-01-01', bank: 0, fixedAssets: 0, otherReceivables: 0, vat: 0, debts: 0 } });
    assert.equal(balanceAt(data, '2025-12-31', noExtra).beforeOpening, true);
  });

  test('the opening balance itself: equity is what is left after the debts', () => {
    const data = dataWith({ opening: { date: '2026-01-01', bank: 10_000_00, fixedAssets: 2_000_00, otherReceivables: 500_00, vat: 300_00, debts: 4_000_00 } });
    const b = balanceAt(data, '2026-01-01', noExtra);
    assert.equal(b.assets.total, 12_500_00);
    assert.equal(b.liabilities.vatPayable, 300_00);
    assert.equal(b.liabilities.equity.total, 8_200_00);
    assert.equal(b.balanced, true);
  });

  test('an open sale is a debtor including btw; paying it moves the amount to the bank', () => {
    const open = dataWith({ entries: [sale({ date: '2026-02-01', amount: 100_00 })] });
    const a = balanceAt(open, '2026-02-28', noExtra);
    assert.equal(a.assets.receivables, 121_00);
    assert.equal(a.assets.bank, 0);
    assert.equal(a.liabilities.vatPayable, 21_00);
    assert.equal(a.liabilities.equity.result, 100_00);
    assert.equal(a.balanced, true);

    const paid = dataWith({ entries: [sale({ date: '2026-02-01', amount: 100_00, status: 'paid', paidDate: '2026-03-05' })] });
    assert.equal(balanceAt(paid, '2026-02-28', noExtra).assets.receivables, 121_00);
    const after = balanceAt(paid, '2026-03-31', noExtra);
    assert.equal(after.assets.receivables, 0);
    assert.equal(after.assets.bank, 121_00);
    assert.equal(after.balanced, true);
  });

  test('a payment date before the sale date counts as paid on the sale date', () => {
    assert.equal(paidOn(sale({ date: '2026-02-01', status: 'paid', paidDate: '2026-01-01' })), '2026-02-01');
    assert.equal(paidOn(sale({ status: 'open' })), null);
    assert.equal(paidOn(sale({ date: '2026-02-01', status: 'paid', paidDate: '' })), '2026-02-01');
  });

  test('an invoice open at the opening date is a debtor and, once paid, adds to the bank', () => {
    const entries = [sale({ date: '2025-12-10', amount: 100_00, status: 'paid', paidDate: '2026-01-20' })];
    const data = dataWith({ entries, opening: { date: '2025-12-31', bank: 1_000_00, fixedAssets: 0, otherReceivables: 0, vat: 21_00, debts: 0 } });
    const start = balanceAt(data, '2025-12-31', noExtra);
    assert.equal(start.assets.receivables, 121_00);
    assert.equal(start.liabilities.equity.total, 1_000_00 + 121_00 - 21_00);
    const later = balanceAt(data, '2026-01-31', noExtra);
    assert.equal(later.assets.receivables, 0);
    assert.equal(later.assets.bank, 1_121_00);
    assert.equal(later.liabilities.equity.result, 0); // the sale is in the opening figures, not in the result after it
    assert.equal(later.balanced, true);
  });

  test('expenses, the private share, deposits, withdrawals and btw payments keep the balance in balance', () => {
    const data = dataWith({
      entries: [
        sale({ date: '2026-01-10', amount: 2000_00, status: 'paid', paidDate: '2026-01-12' }),
        sale({ date: '2026-02-10', amount: 800_00 }),
        expense({ date: '2026-01-15', amount: 242_00 }),
        expense({ date: '2026-02-15', amount: 100_01, bizPct: 33 }),
        expense({ date: '2026-02-16', amount: 50_00, vatRate: 0 }),
        prv({ date: '2026-01-02', dir: 'in', amount: 300_00 }),
        prv({ date: '2026-02-20', dir: 'out', amount: 150_00 }),
        prv({ date: '2026-03-01', dir: 'in', amount: 60_50, natura: true }),
      ],
      vatPayments: [{ id: id(), date: '2026-03-15', amount: 100_00, note: '' }],
      opening: { date: '2025-12-31', bank: 500_00, fixedAssets: 1_200_00, otherReceivables: 0, vat: 40_00, debts: 700_00 },
    });
    for (const day of ['2025-12-31', '2026-01-31', '2026-02-28', '2026-03-31', '2026-12-31']) {
      const b = balanceAt(data, day, noExtra);
      assert.equal(b.balanced, true, day);
      assert.equal(b.assets.total, b.liabilities.total, day);
    }
    const end = balanceAt(data, '2026-03-31', noExtra);
    // the btw payment lowers both the bank and the btw to pay
    const before = balanceAt({ ...data, vatPayments: [] }, '2026-03-31', noExtra);
    assert.equal(before.assets.bank - end.assets.bank, 100_00);
    assert.equal(before.liabilities.vatPayable - end.liabilities.vatPayable, 100_00);
  });

  test('more btw paid than owed becomes a receivable', () => {
    const data = dataWith({ vatPayments: [{ id: id(), date: '2026-02-01', amount: 50_00, note: '' }] });
    const b = balanceAt(data, '2026-02-28', noExtra);
    assert.equal(b.assets.vatReceivable, 50_00);
    assert.equal(b.liabilities.vatPayable, 0);
    assert.equal(b.balanced, true);
    const refund = balanceAt({ ...data, vatPayments: [{ id: id(), date: '2026-02-01', amount: -50_00, note: 'teruggave' }] }, '2026-02-28', noExtra);
    assert.equal(refund.liabilities.vatPayable, 50_00);
    assert.equal(refund.balanced, true);
  });

  test('a webshop fee is a cost and lowers the bank; the balance still balances', () => {
    const data = dataWith({ entries: [sale({ date: '2026-03-01', amount: 100_00, status: 'paid', paidDate: '2026-03-03', x: { fee: 3_00 } })] });
    data.company.modules.webshop = true;
    const b = balanceAt(data, '2026-03-31', { kor: false, extraCosts: (e) => extraCostsOf(data, e) });
    assert.equal(b.assets.bank, 121_00 - 3_00);
    assert.equal(b.liabilities.equity.result, 97_00);
    assert.equal(b.balanced, true);
  });

  test('under the KOR there is no btw anywhere', () => {
    const data = dataWith({ entries: [sale({ amount: 100_00 }), expense({ amount: 50_00 })] });
    const b = balanceAt(data, '2026-12-31', { kor: true });
    assert.equal(b.liabilities.vatPayable, 0);
    assert.equal(b.assets.vatReceivable, 0);
    assert.equal(b.assets.receivables, 100_00);
    assert.equal(b.balanced, true);
  });

  test('a credit note (negative sale) keeps the balance in balance', () => {
    const data = dataWith({ entries: [sale({ amount: 100_00, status: 'paid', paidDate: '2026-03-11' }), sale({ date: '2026-03-20', amount: -40_00 })] });
    const b = balanceAt(data, '2026-03-31', noExtra);
    assert.equal(b.assets.receivables, -48_40);
    assert.equal(b.balanced, true);
  });
});

describe('bank control', () => {
  const base = { date: '2026-01-01', bank: 1_000_00, fixedAssets: 0, otherReceivables: 0, vat: 0, debts: 0 };
  const line = (o) => ({ id: id(), key: id(), date: '2026-02-01', amount: 0, name: '', desc: '', status: 'open', note: '', entryIds: [], ...o });

  test('not available without an opening date or without bank lines', () => {
    assert.equal(bankControl(dataWith(), '2026-12-31', 0).available, false);
    assert.equal(bankControl(dataWith({ opening: base }), '2026-12-31', 0).available, false);
  });

  test('compares the cash from the bookings with the opening balance plus the bank lines', () => {
    const data = dataWith({ opening: base, bankLines: [line({ amount: 200_00 }), line({ amount: -50_00, status: 'other' }), line({ date: '2025-12-31', amount: 9_999_00 })] });
    const c = bankControl(data, '2026-12-31', 1_100_00);
    assert.equal(c.available, true);
    assert.equal(c.fromLines, 1_150_00);
    assert.equal(c.difference, -50_00);
    assert.equal(c.openCount, 1);
    assert.equal(c.openSum, 200_00);
  });
});

describe('schema 7', () => {
  test('older data gets an empty opening balance and no btw payments', () => {
    const data = parseData({ ...dataWith(), schemaVersion: 6, opening: undefined, vatPayments: undefined });
    assert.equal(data.schemaVersion, 7);
    assert.deepEqual(data.opening, { date: '', bank: 0, fixedAssets: 0, otherReceivables: 0, vat: 0, debts: 0 });
    assert.deepEqual(data.vatPayments, []);
  });

  test('migrating version 5 and 2 reaches version 7', () => {
    assert.equal(migrate({ ...dataWith(), schemaVersion: 5 }).schemaVersion, 7);
    assert.equal(migrate({ ...dataWith(), schemaVersion: 2 }).schemaVersion, 7);
  });

  test('the opening balance and btw payments are validated', () => {
    const ok = parseData({ ...dataWith(), opening: { date: '2026-01-01', bank: -5_00, fixedAssets: 1, otherReceivables: 2, vat: -3, debts: 4 }, vatPayments: [{ id: 'v1', date: '2026-04-30', amount: 10_00, note: 'Q1' }] });
    assert.equal(ok.opening.bank, -500);
    assert.equal(ok.vatPayments[0].note, 'Q1');
    const bad = [
      { opening: { date: '2026-13-01' } },
      { opening: { fixedAssets: -1 } },
      { opening: { debts: 1.5 } },
      { vatPayments: [{ id: 'v1', date: '2026-04-30', amount: 0, note: '' }] },
      { vatPayments: [{ id: 'v1', date: 'morgen', amount: 5, note: '' }] },
    ];
    for (const patch of bad) assert.throws(() => parseData({ ...dataWith(), ...patch }), Error, JSON.stringify(patch));
  });

  test('ids of btw payments must be unique across the data', () => {
    assert.throws(() => parseData({ ...dataWith(), entries: [prv({ id: 'x' })], vatPayments: [{ id: 'x', date: '2026-04-30', amount: 5, note: '' }] }), Error);
  });
});
