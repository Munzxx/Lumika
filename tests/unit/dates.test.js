import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { addDays, addMonths, formatDate, isValidIso, monthName, quarterOf, todayIso } from '../../src/js/core/dates.js';

describe('dates', () => {
  test('addMonths clamps to the end of a shorter month', () => {
    assert.equal(addMonths('2026-01-31', 1), '2026-02-28');
    assert.equal(addMonths('2024-01-31', 1), '2024-02-29');
    assert.equal(addMonths('2026-03-31', 1), '2026-04-30');
  });
  test('addMonths crosses year boundaries in both directions', () => {
    assert.equal(addMonths('2026-11-15', 3), '2027-02-15');
    assert.equal(addMonths('2026-01-15', -2), '2025-11-15');
    assert.equal(addMonths('2026-12-31', 12), '2027-12-31');
  });
  test('addDays', () => {
    assert.equal(addDays('2026-12-31', 1), '2027-01-01');
    assert.equal(addDays('2026-03-01', -1), '2026-02-28');
    assert.equal(addDays('2026-03-10', 14), '2026-03-24');
  });
  test('isValidIso rejects impossible dates', () => {
    assert.ok(isValidIso('2024-02-29'));
    assert.ok(!isValidIso('2026-02-29'));
    assert.ok(!isValidIso('2026-02-30'));
    assert.ok(!isValidIso('2026-13-01'));
    assert.ok(!isValidIso('26-01-01'));
    assert.ok(!isValidIso(''));
    assert.ok(!isValidIso(null));
  });
  test('todayIso uses the local date', () => assert.equal(todayIso(new Date(2026, 10, 8, 23, 59)), '2026-11-08'));
  test('quarters', () => {
    assert.equal(quarterOf('2026-01-01'), 0);
    assert.equal(quarterOf('2026-03-31'), 0);
    assert.equal(quarterOf('2026-04-01'), 1);
    assert.equal(quarterOf('2026-12-31'), 3);
  });
  test('Dutch names', () => {
    assert.equal(monthName(2), 'maart');
    assert.match(formatDate('2026-11-08'), /8 nov/);
  });
});
