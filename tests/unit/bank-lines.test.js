import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
  bookExpenseFor,
  countByStatus,
  expenseDifference,
  filterBankLines,
  linkExpense,
  linkSales,
  markOther,
  markPrivate,
  periodRange,
  releaseBankLines,
  salesDifference,
  suggestExpensesFor,
  unlinkLine,
  unlinkedExpenses,
} from '../../src/js/domain/bank-lines.js';
import { DataError } from '../../src/js/store/readers.js';
import { migrate, parseData } from '../../src/js/store/schema.js';
import { dataWith, expense, sale } from './helpers.js';

const line = (overrides = {}) => ({ id: 'b1', key: 'bank:k1', date: '2026-03-10', amount: -12100, name: 'Leverancier BV', desc: 'Factuur 12', status: 'open', note: '', entryIds: [], ...overrides });
const make = (lines, entries = []) => dataWith({ bankLines: lines, entries });
const valid = (data) => parseData(JSON.parse(JSON.stringify(data)));

describe('linking a payment to an expense', () => {
  test('an expense with exactly the same amount within seven days is suggested, a wrong one is not', () => {
    const near = expense({ id: 'e1', amount: 12100, date: '2026-03-12' });
    const far = expense({ id: 'e2', amount: 12100, date: '2026-03-25' });
    const other = expense({ id: 'e3', amount: 12101, date: '2026-03-10' });
    const data = make([line()], [near, far, other]);
    assert.deepEqual(suggestExpensesFor(data, data.bankLines[0]).map((e) => e.id), ['e1']);
    assert.deepEqual(suggestExpensesFor(data, line({ amount: 500 })), [], 'money coming in never suggests an expense');
  });
  test('linking keeps the expense as it is and shows a difference', () => {
    const data = make([line()], [expense({ id: 'e1', amount: 12000 })]);
    assert.deepEqual(linkExpense(data, 'b1', 'e1'), { ok: true });
    assert.equal(data.bankLines[0].status, 'linked');
    assert.deepEqual(data.bankLines[0].entryIds, ['e1']);
    assert.equal(expenseDifference(data, data.bankLines[0]), 100);
    assert.equal(data.entries[0].amount, 12000);
    assert.doesNotThrow(() => valid(data));
    assert.deepEqual(unlinkedExpenses(data), []);
  });
  test('one expense belongs to one line, and money in cannot be linked to an expense', () => {
    const data = make([line(), line({ id: 'b2', key: 'bank:k2' }), line({ id: 'b3', key: 'bank:k3', amount: 500 })], [expense({ id: 'e1', amount: 12100 })]);
    assert.ok(linkExpense(data, 'b1', 'e1').ok);
    assert.match(linkExpense(data, 'b2', 'e1').error, /al aan een andere/);
    assert.match(linkExpense(data, 'b3', 'e1').error, /bijschrijving/);
    assert.match(linkExpense(data, 'nope', 'e1').error, /bestaat niet/);
  });
  test('a new expense gets the amount of the bank, and a receipt when chosen', () => {
    const data = make([line()]);
    data.receipts.push({ id: 'r1', createdAt: 1, name: 'Bon', party: '', note: '', size: 10 });
    const result = bookExpenseFor(data, 'b1', { party: 'Leverancier BV', cat: 'Marketing', receipt: 'r1' });
    assert.ok(result.ok);
    const [entry] = data.entries;
    assert.equal(entry.amount, 12100);
    assert.equal(entry.date, '2026-03-10');
    assert.equal(entry.cat, 'Marketing');
    assert.equal(entry.src, 'bank:k1:exp');
    assert.equal(data.receipts[0].entryId, entry.id);
    assert.equal(data.bankLines[0].status, 'linked');
    assert.doesNotThrow(() => valid(data));
    assert.match(bookExpenseFor(make([line({ amount: 100 })]), 'b1').error, /bijschrijving/);
  });
  test('under the KOR a new expense has no btw', () => {
    const data = make([line()]);
    data.company.kor = true;
    bookExpenseFor(data, 'b1', { vatRate: 21 });
    assert.equal(data.entries[0].vatRate, 0);
  });
});

describe('linking money in to sales', () => {
  const sales = () => [sale({ id: 's1', amount: 10000, vatRate: 21 }), sale({ id: 's2', amount: 5000, vatRate: 0 })];
  test('one or more sales, with the difference shown, and open sales become paid', () => {
    const data = make([line({ amount: 17100 })], sales());
    assert.ok(linkSales(data, 'b1', ['s1', 's2']).ok);
    assert.equal(data.bankLines[0].status, 'linked');
    assert.equal(salesDifference(data, data.bankLines[0]), 17100 - 12100 - 5000);
    assert.ok(data.entries.every((e) => e.status === 'paid' && e.paidDate === '2026-03-10'));
    assert.doesNotThrow(() => valid(data));
  });
  test('the bank never creates revenue: there must be sales, and money out cannot be linked', () => {
    const data = make([line({ amount: 500 }), line({ id: 'b2', key: 'bank:k2' })], sales());
    assert.match(linkSales(data, 'b1', []).error, /minstens één/);
    assert.match(linkSales(data, 'b1', ['weg']).error, /bestaat niet/);
    assert.match(linkSales(data, 'b2', ['s1']).error, /betaling/);
    assert.equal(data.entries.length, 2);
  });
  test('a sale cannot be paid by two lines', () => {
    const data = make([line({ amount: 500 }), line({ id: 'b2', key: 'bank:k2', amount: 500 })], sales());
    linkSales(data, 'b1', ['s1']);
    assert.match(linkSales(data, 'b2', ['s1']).error, /al aan een andere/);
  });
  test('changing the choice replaces the old link', () => {
    const data = make([line({ amount: 500 })], sales());
    linkSales(data, 'b1', ['s1']);
    linkSales(data, 'b1', ['s2']);
    assert.deepEqual(data.bankLines[0].entryIds, ['s2']);
  });
});

describe('overig, private and undoing', () => {
  test('"overig" needs a reason', () => {
    const data = make([line()]);
    assert.match(markOther(data, 'b1', '  ').error, /waarom/);
    assert.ok(markOther(data, 'b1', 'Overboeking tussen eigen rekeningen').ok);
    assert.equal(data.bankLines[0].status, 'other');
    assert.doesNotThrow(() => valid(data));
  });
  test('private makes a private booking with the right direction, and undoing removes it', () => {
    const data = make([line({ amount: -2500 }), line({ id: 'b2', key: 'bank:k2', amount: 1500 })]);
    markPrivate(data, 'b1');
    markPrivate(data, 'b2');
    assert.deepEqual(data.entries.map((e) => [e.type, e.dir, e.amount]), [['prv', 'out', 2500], ['prv', 'in', 1500]]);
    assert.doesNotThrow(() => valid(data));
    unlinkLine(data, 'b1');
    assert.equal(data.entries.length, 1);
    assert.equal(data.bankLines[0].status, 'open');
    assert.deepEqual(data.bankLines[0].entryIds, []);
  });
  test('unlinking an expense keeps the expense', () => {
    const data = make([line()], [expense({ id: 'e1', amount: 12100 })]);
    linkExpense(data, 'b1', 'e1');
    unlinkLine(data, 'b1');
    assert.equal(data.entries.length, 1);
    assert.equal(data.bankLines[0].status, 'open');
  });
  test('deleting a booking frees its line', () => {
    const data = make([line()], [expense({ id: 'e1', amount: 12100 })]);
    linkExpense(data, 'b1', 'e1');
    data.entries.pop();
    releaseBankLines(data, 'e1');
    assert.equal(data.bankLines[0].status, 'open');
    assert.doesNotThrow(() => valid(data));
  });
});

describe('the list', () => {
  const lines = [
    line({ id: 'a', date: '2026-01-05', amount: -500, name: 'Google Ads', desc: 'Kosten' }),
    line({ id: 'b', key: 'k2', date: '2026-02-10', amount: 12345, name: 'Mollie', status: 'other', note: 'Uitbetaling' }),
    line({ id: 'c', key: 'k3', date: '2026-11-02', amount: -9900, name: 'Bol', desc: 'Retour' }),
  ];
  test('filters by text, status, period and amount, newest first', () => {
    const data = make(lines);
    assert.deepEqual(filterBankLines(data, {}).map((l) => l.id), ['c', 'b', 'a']);
    assert.deepEqual(filterBankLines(data, { q: 'google' }).map((l) => l.id), ['a']);
    assert.deepEqual(filterBankLines(data, { q: 'uitbetaling' }).map((l) => l.id), ['b']);
    assert.deepEqual(filterBankLines(data, { q: '123,45' }).map((l) => l.id), ['b']);
    assert.deepEqual(filterBankLines(data, { status: 'other' }).map((l) => l.id), ['b']);
    assert.deepEqual(filterBankLines(data, { from: '2026-02-01', to: '2026-06-30' }).map((l) => l.id), ['b']);
    assert.deepEqual(filterBankLines(data, { min: 1000, max: 10000 }).map((l) => l.id), ['c'], 'amount filters ignore the sign');
    assert.deepEqual(countByStatus(data), { all: 3, open: 2, linked: 0, other: 1, private: 0 });
  });
  test('named periods follow today', () => {
    assert.deepEqual(periodRange('year', '2026-11-25'), ['2026-01-01', '2026-12-31']);
    assert.deepEqual(periodRange('quarter', '2026-11-25'), ['2026-10-01', '2026-12-31']);
    assert.deepEqual(periodRange('lastquarter', '2026-11-25'), ['2026-07-01', '2026-09-30']);
    assert.deepEqual(periodRange('lastquarter', '2026-02-10'), ['2025-10-01', '2025-12-31']);
    assert.deepEqual(periodRange('lastyear', '2026-11-25'), ['2025-01-01', '2025-12-31']);
    assert.deepEqual(periodRange('all', '2026-11-25'), [null, null]);
  });
});

describe('schema 5: migration and validation', () => {
  const v4 = (bankLines, entries = []) => ({ ...dataWith({}), schemaVersion: 4, bankLines, entries });
  const old = (overrides) => ({ id: 'b1', key: 'bank:k1', date: '2026-03-10', amount: -12100, desc: 'x', status: 'matched', note: 'n', ...overrides });
  test('old statuses become the new ones, and a booked line finds its expense by its source key', () => {
    const entries = [expense({ id: 'e1', src: 'bank:k2:exp' }), { id: 'p1', type: 'prv', date: '2026-03-10', party: '', desc: 'Privé', amount: 100, dir: 'in', natura: false, createdAt: 1, x: {}, src: 'bank:k3:prv' }];
    const data = parseData(v4([
      old({ id: 'b1', key: 'bank:k1', status: 'matched' }),
      old({ id: 'b2', key: 'bank:k2', status: 'booked' }),
      old({ id: 'b3', key: 'bank:k3', status: 'prive', amount: 100 }),
      old({ id: 'b4', key: 'bank:k4', status: 'neutral' }),
      old({ id: 'b5', key: 'bank:k5', status: 'booked' }), // its expense was deleted
    ], entries));
    assert.deepEqual(data.bankLines.map((l) => [l.status, l.entryIds]), [['other', []], ['linked', ['e1']], ['private', ['p1']], ['other', []], ['open', []]]);
    assert.equal(data.schemaVersion, 10);
    assert.equal(data.bankLines[0].name, '');
  });
  test('the links are checked', () => {
    const e1 = expense({ id: 'e1', amount: 12100 });
    const ok = { ...dataWith({ entries: [e1] }), bankLines: [line({ status: 'linked', entryIds: ['e1'] })] };
    assert.doesNotThrow(() => valid(ok));
    const bad = (bankLines, entries = [e1]) => assert.throws(() => valid({ ...dataWith({ entries }), bankLines }), DataError);
    bad([line({ status: 'linked', entryIds: ['weg'] })]);
    bad([line({ status: 'linked', entryIds: [] })]);
    bad([line({ status: 'open', entryIds: ['e1'] })]);
    bad([line({ status: 'linked', entryIds: ['e1'] }), line({ id: 'b2', key: 'k2', status: 'linked', entryIds: ['e1'] })]);
    bad([line({ status: 'linked', amount: 500, entryIds: ['e1'] })]); // money in cannot point at an expense
    bad([line({ status: 'private', entryIds: ['e1'] })]);
  });
  test('data of version 4 passes through migrate', () => assert.equal(migrate(v4([])).schemaVersion, 10));
});
