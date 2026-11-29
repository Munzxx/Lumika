import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { autoGenerate, dueDates, fillTokens, generateFor, planDue, previewDue, resetNext, sequenceDate } from '../../src/js/domain/recurring.js';
import { dataWith, id } from './helpers.js';

const item = (overrides = {}) => ({
  id: id(),
  kind: 'exp',
  party: 'Shopify',
  desc: 'Abonnement {maand} {jaar}',
  amount: 36_00,
  vatRate: 21,
  cat: 'Software en abonnementen',
  bizPct: 100,
  every: 'month',
  start: '2026-01-10',
  end: '',
  x: {},
  k: 0,
  last: '',
  ...overrides,
});

describe('schedule', () => {
  test('dates are calculated from the start, so month ends do not drift', () => {
    const r = item({ start: '2026-01-31' });
    assert.equal(sequenceDate(r, 1), '2026-02-28');
    assert.equal(sequenceDate(r, 2), '2026-03-31');
    assert.equal(sequenceDate(r, 3), '2026-04-30');
  });
  test('quarterly and yearly steps', () => {
    assert.equal(sequenceDate(item({ every: 'quarter', start: '2026-01-01' }), 2), '2026-07-01');
    assert.equal(sequenceDate(item({ every: 'year', start: '2026-05-15' }), 1), '2027-05-15');
  });
  test('tokens', () => assert.equal(fillTokens('Abonnement {maand} {jaar}', '2026-03-10'), 'Abonnement maart 2026'));
  test('due dates stop at today and at the end date', () => {
    assert.equal(dueDates(item(), '2026-03-09').length, 2); // 10 jan, 10 feb
    assert.equal(dueDates(item(), '2026-03-10').length, 3);
    assert.equal(dueDates(item({ end: '2026-02-10' }), '2026-12-31').length, 2);
  });
  test('resetNext skips what already exists', () => {
    const r = item({ last: '2026-03-10' });
    resetNext(r);
    assert.equal(r.k, 3);
  });
});

describe('generating bookings', () => {
  test('creates the due bookings once, even when run again', () => {
    const data = dataWith();
    const r = item();
    data.recurring.push(r);
    assert.equal(generateFor(data, r, '2026-03-15'), 3);
    assert.equal(generateFor(data, r, '2026-03-15'), 0);
    assert.equal(data.entries.length, 3);
    assert.equal(r.last, '2026-03-10');
    assert.equal(r.k, 3);
    assert.equal(generateFor(data, r, '2026-04-10'), 1);
    assert.equal(data.entries.length, 4);
  });
  test('an expense booking carries the recurring values', () => {
    const data = dataWith();
    const r = item();
    data.recurring.push(r);
    generateFor(data, r, '2026-01-10');
    const [entry] = data.entries;
    assert.equal(entry.type, 'exp');
    assert.equal(entry.desc, 'Abonnement januari 2026');
    assert.equal(entry.amount, 36_00);
    assert.equal(entry.recurringId, r.id);
    assert.equal(entry.receipt, false);
    assert.equal(entry.date, '2026-01-10');
  });
  test('sales get consecutive numbers and a due date', () => {
    const data = dataWith();
    data.company.payDays = 30;
    const r = item({ kind: 'inc', desc: 'Huur {maand}' });
    data.recurring.push(r);
    generateFor(data, r, '2026-03-31');
    assert.deepEqual(data.entries.map((e) => e.number), ['2026-0001', '2026-0002', '2026-0003']);
    assert.equal(data.entries[0].due, '2026-02-09');
    assert.equal(data.entries[0].status, 'open');
  });
  test('a payment term of 0 days is respected', () => {
    const data = dataWith();
    data.company.payDays = 0;
    const r = item({ kind: 'inc' });
    data.recurring.push(r);
    generateFor(data, r, '2026-01-10');
    assert.equal(data.entries[0].due, '2026-01-10');
  });
  test('no numbers when numbering is off', () => {
    const data = dataWith();
    data.company.autoNumber = false;
    const r = item({ kind: 'inc' });
    data.recurring.push(r);
    generateFor(data, r, '2026-01-10');
    assert.equal(data.entries[0].number, '');
  });
});

describe('confirmation for many bookings', () => {
  test('a normal catch-up is created automatically', () => {
    const data = dataWith();
    data.recurring.push(item({ start: '2026-01-10' }));
    const result = autoGenerate(data, '2026-12-31');
    assert.equal(result.created, 12);
    assert.equal(result.held.length, 0);
  });
  test('more than 12 waiting bookings are held back', () => {
    const data = dataWith();
    const r = item({ start: '2025-01-10' });
    data.recurring.push(r);
    const result = autoGenerate(data, '2026-12-31');
    assert.equal(result.created, 0);
    assert.equal(data.entries.length, 0);
    assert.equal(result.held.length, 1);
    assert.equal(result.held[0].count, 24);
    assert.equal(result.held[0].first, '2025-01-10');
    assert.equal(result.held[0].last, '2026-12-10');
  });
  test('held items are created after confirmation, others are not blocked', () => {
    const data = dataWith();
    const slow = item({ start: '2025-01-10' });
    const fresh = item({ start: '2026-11-01' });
    data.recurring.push(slow, fresh);
    const { created, held } = autoGenerate(data, '2026-11-08');
    assert.equal(created, 1);
    assert.equal(held.length, 1);
    generateFor(data, slow, '2026-11-08');
    assert.equal(data.entries.length, 1 + 22);
  });
  test('plan and preview', () => {
    const data = dataWith();
    data.recurring.push(item({ start: '2026-01-10' }));
    assert.equal(planDue(data, '2026-03-10')[0].count, 3);
    assert.deepEqual(previewDue(item({ start: '2026-01-10' }), '2026-02-20'), { count: 2, first: '2026-01-10', last: '2026-02-10' });
    assert.deepEqual(previewDue(item({ start: '2027-01-10' }), '2026-02-20'), { count: 0, first: '', last: '' });
  });
  test('at most 240 bookings are created in one go', () => {
    const data = dataWith();
    const r = item({ start: '2000-01-01' });
    data.recurring.push(r);
    assert.equal(generateFor(data, r, '2026-11-08'), 240);
  });
});
