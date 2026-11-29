import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { fitSize } from '../../src/js/core/image.js';
import { applyPlan } from '../../src/js/domain/import/apply.js';
import { emptySources, ingestText } from '../../src/js/domain/import/ingest.js';
import { buildPlan, effective, validatePlan } from '../../src/js/domain/import/plan.js';
import { linkReceipt, newReceipt, rankReceipts, receiptDay, receiptsOf, releaseReceipts, removeReceipt, suggestExpenses, suggestReceipts, unlinkReceipt } from '../../src/js/domain/receipts.js';
import { buildBackup, parseBackupFile } from '../../src/js/store/backup.js';
import { DataError } from '../../src/js/store/readers.js';
import { dataWith, expense } from './helpers.js';

const rcpt = (id, overrides = {}) => ({ id, createdAt: Date.UTC(2026, 10, 1), name: '', party: '', note: '', size: 100, ...overrides });
const JPEG = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQ==';

describe('suggesting receipts', () => {
  const target = { amount: 1464, date: '2026-11-13' };
  test('an equal amount within seven days fits, anything else does not', () => {
    const list = [
      rcpt('near', { amount: 1464, date: '2026-11-12' }),
      rcpt('edge', { amount: 1464, date: '2026-11-20' }),
      rcpt('late', { amount: 1464, date: '2026-11-21' }),
      rcpt('other', { amount: 1465, date: '2026-11-13' }),
      rcpt('noamount', { date: '2026-11-13' }),
    ];
    assert.deepEqual(suggestReceipts(list, target).map((r) => r.id), ['near', 'edge']);
  });
  test('a receipt that is already linked is never suggested', () => {
    assert.deepEqual(suggestReceipts([rcpt('a', { amount: 1464, date: '2026-11-13', entryId: 'e1' })], target), []);
  });
  test('without a date on the receipt the day the photo was added counts', () => {
    const r = rcpt('a', { amount: 1464, createdAt: new Date(2026, 10, 12, 12).getTime() });
    assert.equal(receiptDay(r), '2026-11-12');
    assert.equal(suggestReceipts([r], target).length, 1);
  });
  test('ranking puts suggested receipts first, then the closest date, and skips linked ones', () => {
    const list = [
      rcpt('far', { date: '2026-10-01' }),
      rcpt('linked', { date: '2026-11-13', entryId: 'e1' }),
      rcpt('close', { date: '2026-11-12' }),
      rcpt('fit', { amount: 1464, date: '2026-11-19' }),
    ];
    assert.deepEqual(rankReceipts(list, target).map((r) => r.id), ['fit', 'close', 'far']);
  });
  test('expenses that fit a receipt: equal gross amount, near date, no receipt yet', () => {
    const fits = expense({ id: 'x1', amount: 1464, date: '2026-11-13' });
    const wrongAmount = expense({ id: 'x2', amount: 1000, date: '2026-11-13' });
    const taken = expense({ id: 'x3', amount: 1464, date: '2026-11-13' });
    const receipts = [rcpt('had', { entryId: 'x3' })];
    const r = rcpt('new', { amount: 1464, date: '2026-11-14' });
    assert.deepEqual(suggestExpenses([fits, wrongAmount, taken], receipts, r).map((e) => e.id), ['x1']);
    assert.deepEqual(suggestExpenses([fits], receipts, rcpt('noamount', { date: '2026-11-14' })), []);
  });
});

describe('linking receipts', () => {
  test('linking marks the expense as having its bon; unlinking and releasing keep the receipt', () => {
    const data = dataWith({ entries: [expense({ id: 'e1', receipt: false })], receipts: [rcpt('r1'), rcpt('r2')] });
    assert.equal(linkReceipt(data, 'r1', 'e1'), true);
    assert.equal(data.entries[0].receipt, true);
    assert.deepEqual(receiptsOf(data, 'e1').map((r) => r.id), ['r1']);
    unlinkReceipt(data, 'r1');
    assert.equal(data.receipts[0].entryId, undefined);
    linkReceipt(data, 'r2', 'e1');
    releaseReceipts(data, 'e1');
    assert.equal(data.receipts.length, 2);
    assert.ok(data.receipts.every((r) => !r.entryId));
  });
  test('only an existing expense can be linked', () => {
    const data = dataWith({ receipts: [rcpt('r1')] });
    assert.equal(linkReceipt(data, 'r1', 'weg'), false);
    assert.equal(linkReceipt(data, 'weg', 'e1'), false);
  });
  test('removing a receipt removes only that receipt', () => {
    const data = dataWith({ receipts: [rcpt('r1'), rcpt('r2')] });
    removeReceipt(data, 'r1');
    assert.deepEqual(data.receipts.map((r) => r.id), ['r2']);
  });
  test('a new receipt starts open and empty', () => {
    const r = newReceipt({ size: 5 });
    assert.equal(r.size, 5);
    assert.equal(r.entryId, undefined);
    assert.equal(r.amount, undefined);
  });
});

describe('photo size', () => {
  test('the longest side is scaled down to the maximum and never scaled up', () => {
    assert.deepEqual(fitSize(4000, 3000, 1600), { width: 1600, height: 1200 });
    assert.deepEqual(fitSize(3000, 4000, 1600), { width: 1200, height: 1600 });
    assert.deepEqual(fitSize(800, 600, 1600), { width: 800, height: 600 });
    assert.deepEqual(fitSize(10000, 1, 1600), { width: 1600, height: 1 });
  });
});

describe('receipts in the import', () => {
  const HEADER = '"Date","Interest Date","Amount","Account","Counterparty","Name","Description"\n';
  const debit = (date, amount, name, desc) => `"${date}","${date}","${amount}","NL00BUNQ0000000001","NL00TEST0000000099","${name}","${desc}"\n`;
  function plan(lines, receipts) {
    const sources = emptySources();
    const result = ingestText(sources, 'bank.csv', HEADER + lines.join(''));
    assert.equal(result.ok, true, result.message);
    const data = dataWith({ receipts });
    data.company.kor = true;
    return { data, plan: buildPlan({ sources, data, today: '2026-11-15' }) };
  }
  const item = (p, n = 0) => p.items.filter((i) => i.kind === 'bank')[n];

  test('exactly one fitting receipt is preselected for the debit', () => {
    const { plan: p } = plan([debit('2026-11-13', '-14,64', 'Testwinkel', 'Boodschappen')], [rcpt('r1', { amount: 1464, date: '2026-11-12' })]);
    assert.equal(effective(item(p), {}).receipt, 'r1');
    assert.deepEqual(item(p).receiptIds, ['r1']);
  });
  test('several fitting receipts are not preselected, with a hint to choose', () => {
    const { plan: p } = plan([debit('2026-11-13', '-14,64', 'Testwinkel', 'Boodschappen')], [rcpt('r1', { amount: 1464, date: '2026-11-12' }), rcpt('r2', { amount: 1464, date: '2026-11-13' })]);
    assert.equal(effective(item(p), {}).receipt, '');
    assert.match(item(p).receiptHint, /Meerdere bonnen/);
  });
  test('one receipt is suggested for one line only', () => {
    const { plan: p } = plan(
      [debit('2026-11-12', '-14,64', 'Testwinkel', 'Eerste'), debit('2026-11-13', '-14,64', 'Testwinkel', 'Tweede')],
      [rcpt('r1', { amount: 1464, date: '2026-11-12' })],
    );
    const chosen = p.items.filter((i) => i.kind === 'bank').map((i) => effective(i, {}).receipt);
    assert.equal(chosen.filter(Boolean).length, 1);
  });
  test('a credit never gets a receipt', () => {
    const { plan: p } = plan(['"2026-11-13","2026-11-13","14,64","NL00BUNQ0000000001","NL00TEST0000000099","Klant","Betaling"\n'], [rcpt('r1', { amount: 1464, date: '2026-11-12' })]);
    assert.deepEqual(item(p).receiptIds, []);
  });
  test('booking the line as an expense links the receipt and marks the expense', () => {
    const { data, plan: p } = plan([debit('2026-11-13', '-14,64', 'Testwinkel', 'Boodschappen')], [rcpt('r1', { amount: 1464, date: '2026-11-12' })]);
    const decisions = { [item(p).id]: { action: 'expense', include: true, cat: 'Overig' } };
    const created = applyPlan(data, p, decisions);
    assert.equal(created.exp, 1);
    assert.equal(created.receipts, 1);
    const entry = data.entries.find((e) => e.type === 'exp');
    assert.equal(entry.amount, 1464);
    assert.equal(entry.receipt, true);
    assert.equal(data.receipts[0].entryId, entry.id);
  });
  test('a receipt that was not chosen stays open, and "no receipt" overrides the suggestion', () => {
    const { data, plan: p } = plan([debit('2026-11-13', '-14,64', 'Testwinkel', 'Boodschappen')], [rcpt('r1', { amount: 1464, date: '2026-11-12' })]);
    const created = applyPlan(data, p, { [item(p).id]: { action: 'expense', include: true, receipt: '' } });
    assert.equal(created.receipts, 0);
    assert.equal(data.receipts[0].entryId, undefined);
    assert.equal(data.entries.find((e) => e.type === 'exp').receipt, false);
  });
  test('the same receipt on two lines, or one that is gone, is refused', () => {
    const { plan: p } = plan(
      [debit('2026-11-12', '-14,64', 'Testwinkel', 'Eerste'), debit('2026-11-13', '-14,64', 'Testwinkel', 'Tweede')],
      [rcpt('r1', { amount: 1464, date: '2026-11-12' })],
    );
    const [a, b] = p.items.filter((i) => i.kind === 'bank');
    const both = { [a.id]: { action: 'expense', include: true, receipt: 'r1' }, [b.id]: { action: 'expense', include: true, receipt: 'r1' } };
    assert.match(validatePlan(p, both).join(' '), /Dezelfde bon/);
    assert.match(validatePlan(p, { [a.id]: { action: 'expense', include: true, receipt: 'weg' } }).join(' '), /bestaat niet meer/);
    assert.deepEqual(validatePlan(p, { [a.id]: { action: 'expense', include: true, receipt: 'r1' } }), []);
  });
});

describe('backup with photos', () => {
  const base = () => dataWith({ receipts: [rcpt('r1'), rcpt('r2')] });
  test('photos travel with the backup and come back', () => {
    const text = buildBackup(base(), new Date('2026-11-15T10:00:00Z'), { r1: JPEG });
    const { data, photos } = parseBackupFile(text);
    assert.equal(data.receipts.length, 2);
    assert.deepEqual(photos, { r1: JPEG });
  });
  test('a backup without photos has none, and no empty photos key', () => {
    const text = buildBackup(base());
    assert.equal(JSON.parse(text).photos, undefined);
    assert.deepEqual(parseBackupFile(text).photos, {});
    assert.equal(JSON.parse(buildBackup(base(), new Date(), {})).photos, undefined);
  });
  test('a photo whose receipt is not in the data is left out', () => {
    const text = buildBackup(base(), new Date(), { r1: JPEG, spook: JPEG });
    assert.deepEqual(parseBackupFile(text).photos, { r1: JPEG });
  });
  test('something that is not a JPEG data URL is refused', () => {
    for (const bad of ['data:text/html;base64,PGI+', 'javascript:alert(1)', 'data:image/jpeg;base64,<script>', 5, null]) {
      const text = buildBackup(base(), new Date(), { r1: bad });
      assert.throws(() => parseBackupFile(text), DataError, String(bad));
    }
  });
});
