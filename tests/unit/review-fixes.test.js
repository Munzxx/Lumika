// Regression tests for problems found in review. Each one failed before it was fixed.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { CORRUPT_STORAGE_KEY, STORAGE_KEY } from '../../src/js/constants.js';
import { calcYear } from '../../src/js/domain/ledger.js';
import { autoGenerate, resetNext } from '../../src/js/domain/recurring.js';
import { buildBackup, parseBackup } from '../../src/js/store/backup.js';
import { parseData } from '../../src/js/store/schema.js';
import { createStore } from '../../src/js/store/store.js';
import { dataWith, expense, id, sale } from './helpers.js';
import { v1Fixture } from './v1-fixture.js';

/** In-memory storage that can also list its keys. */
function listingStorage(initial) {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => void map.set(key, String(value)),
    removeItem: (key) => void map.delete(key),
    keys: () => [...map.keys()],
    values: () => [...map.values()],
  };
}

describe('unreadable data is never lost', () => {
  test('a second unreadable load keeps the first copy and stores the new text too', () => {
    const storage = listingStorage({ [CORRUPT_STORAGE_KEY]: 'FIRST', [STORAGE_KEY]: '{second' });
    createStore(storage).load();
    assert.equal(storage.getItem(CORRUPT_STORAGE_KEY), 'FIRST');
    assert.ok(storage.values().includes('{second'), 'the newer unreadable text must be kept as well');
  });

  test('the same unreadable text is not copied again and again', () => {
    const storage = listingStorage({ [STORAGE_KEY]: '{kapot' });
    const store = createStore(storage);
    store.load();
    store.load();
    assert.equal(storage.getItem(CORRUPT_STORAGE_KEY), '{kapot');
    assert.equal(storage.keys().filter((k) => k.startsWith(CORRUPT_STORAGE_KEY)).length, 1);
  });
});

describe('version 1 data with gaps is migrated instead of refused', () => {
  const migrate = (change) => {
    const v1 = v1Fixture();
    change(v1);
    return parseData(v1);
  };
  test('null createdAt', () => assert.equal(migrate((d) => (d.entries[0].createdAt = null)).entries[0].createdAt, 0));
  test('payDays as text', () => assert.equal(migrate((d) => (d.company.payDays = '14')).company.payDays, 14));
  test('contact without type', () => {
    const data = migrate((d) => {
      d.contacts = [{ id: 'c9', name: 'Zonder soort' }];
    });
    assert.equal(data.contacts[0].type, 'klant');
  });
  test('business share 0 or a fraction stays inside 1..100', () => {
    const data = migrate((d) => {
      d.entries[1].bizPct = 0;
      d.recurring[0].bizPct = 0.4;
    });
    assert.equal(data.entries[1].bizPct, 100);
    assert.equal(data.recurring[0].bizPct, 1);
  });
});

describe('ids', () => {
  test('a long rental id still gives a valid schedule id after a round trip', () => {
    const longId = 'r'.repeat(62);
    const data = dataWith();
    data.moduleData.verhuur.rentals.push({ id: longId, name: 'Loods', tenant: 'T', rent: 100_000, vatRate: 0, deposit: 0, start: '2026-01-01', end: '', note: '' });
    data.recurring.push({ id: `rent-${longId}`, kind: 'inc', party: 'T', desc: 'Huur', amount: 100_000, vatRate: 0, cat: 'Overig', bizPct: 100, every: 'month', start: '2026-01-01', end: '', x: {}, k: 0, last: '' });
    assert.doesNotThrow(() => parseBackup(buildBackup(data)));
  });
});

describe('category names', () => {
  test('"constructor" and "__proto__" are ordinary categories', () => {
    const data = dataWith();
    data.entries.push(expense({ cat: 'constructor', amount: 1000, vatRate: 0 }), expense({ cat: '__proto__', amount: 500, vatRate: 0 }));
    const calc = calcYear(data, 2026, { kor: false });
    assert.equal(calc.categories.constructor, 1000);
    assert.equal(calc.categories.__proto__, 500);
    assert.equal(Object.values(calc.categories).reduce((a, b) => a + b, 0), calc.costs);
  });
});

const monthly = (overrides) => ({
  id: id(), kind: 'inc', party: 'Huurder', desc: 'Huur {maand}', amount: 100_000, vatRate: 0, cat: 'Overig', bizPct: 100,
  every: 'month', start: '2026-01-01', end: '', x: {}, k: 0, last: '', ...overrides,
});

describe('recurring schedules', () => {
  test('changing the day of the month does not book a month twice', () => {
    const item = monthly({ start: '2026-01-31', last: '2026-03-15' });
    resetNext(item);
    assert.equal(item.k, 3); // January, February and March are booked; next is April
  });

  test('moving the start later skips nothing and repeats nothing', () => {
    const item = monthly({ start: '2026-01-15', last: '2026-03-15' });
    resetNext(item);
    assert.equal(item.k, 3);
  });

  test('invoice numbers follow invoice dates across items', () => {
    const data = dataWith();
    data.recurring.push(monthly({ start: '2026-01-01' }), monthly({ start: '2026-02-01' }));
    const { created } = autoGenerate(data, '2026-03-15');
    assert.equal(created, 5);
    const dates = data.entries.map((e) => e.date);
    assert.deepEqual(dates, [...dates].sort());
    assert.deepEqual(data.entries.map((e) => e.number), ['2026-0001', '2026-0002', '2026-0003', '2026-0004', '2026-0005']);
  });

  test('running the generator again creates nothing', () => {
    const data = dataWith();
    data.recurring.push(monthly({ start: '2026-01-01' }));
    autoGenerate(data, '2026-03-15');
    assert.equal(autoGenerate(data, '2026-03-15').created, 0);
    assert.equal(data.entries.length, 3);
  });
});

test('a sale keeps its entries when listed in the same year', () => {
  const data = dataWith();
  data.entries.push(sale({ date: '2026-05-01' }));
  assert.equal(calcYear(data, 2026, { kor: false }).inc.length, 1);
});
