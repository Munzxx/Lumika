import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import '../../src/js/modules/index.js';
import { createChangeTracker, DELETED_MAX_AGE_MS } from '../../src/js/store/changes.js';
import { defaultData, migrate, parseData } from '../../src/js/store/schema.js';
import { DataError } from '../../src/js/store/readers.js';
import { dataWith } from './helpers.js';

const NOW = 1_800_000_000_000;

function sample() {
  const data = defaultData();
  data.setup = true;
  data.contacts.push({ id: 'c1', name: 'Klant', type: 'klant', kvk: '', btw: '', email: '', note: '' });
  data.entries.push(
    { id: 'e1', type: 'inc', date: '2026-11-01', party: 'Klant', desc: 'Verkoop', amount: 1000, createdAt: 1, x: {}, vatRate: 0, number: '', status: 'open' },
    { id: 'e2', type: 'inc', date: '2026-11-02', party: 'Klant', desc: 'Verkoop 2', amount: 2000, createdAt: 2, x: {}, vatRate: 0, number: '', status: 'open' },
  );
  return data;
}

describe('change tracking', () => {
  test('nothing changed means nothing is stamped', () => {
    const data = sample();
    const tracker = createChangeTracker(data);
    assert.equal(tracker.apply(data, NOW), false);
    assert.equal(data.entries[0].updatedAt, undefined);
    assert.deepEqual(data.deleted, []);
  });

  test('a new record and an edited record are stamped; the others are not', () => {
    const data = sample();
    const tracker = createChangeTracker(data);
    data.entries[0].amount = 1500;
    data.entries.push({ ...data.entries[1], id: 'e3' });
    assert.equal(tracker.apply(data, NOW), true);
    assert.equal(data.entries[0].updatedAt, NOW);
    assert.equal(data.entries[1].updatedAt, undefined);
    assert.equal(data.entries[2].updatedAt, NOW);
  });

  test('a record is stamped once per change, not again on the next save', () => {
    const data = sample();
    const tracker = createChangeTracker(data);
    data.entries[0].amount = 1500;
    tracker.apply(data, NOW);
    assert.equal(tracker.apply(data, NOW + 5000), false);
    assert.equal(data.entries[0].updatedAt, NOW);
    data.entries[0].amount = 1600;
    tracker.apply(data, NOW + 9000);
    assert.equal(data.entries[0].updatedAt, NOW + 9000);
  });

  test('a removed record is written to the deleted list, in any list', () => {
    const data = sample();
    const tracker = createChangeTracker(data);
    data.entries.splice(0, 1);
    data.contacts.splice(0, 1);
    assert.equal(tracker.apply(data, NOW), true);
    assert.deepEqual(data.deleted.map((d) => [d.id, d.at]).sort(), [['c1', NOW], ['e1', NOW]]);
  });

  test('a record that comes back is no longer deleted', () => {
    const data = sample();
    const tracker = createChangeTracker(data);
    const [gone] = data.entries.splice(0, 1);
    tracker.apply(data, NOW);
    data.entries.unshift(gone);
    tracker.apply(data, NOW + 1000);
    assert.deepEqual(data.deleted, []);
    assert.equal(data.entries[0].updatedAt, NOW + 1000);
  });

  test('old removals are dropped after a year', () => {
    const data = sample();
    data.deleted.push({ id: 'old1', at: NOW - DELETED_MAX_AGE_MS - 1 }, { id: 'recent1', at: NOW - 1000 });
    const tracker = createChangeTracker(data);
    tracker.apply(data, NOW);
    assert.deepEqual(data.deleted.map((d) => d.id), ['recent1']);
  });

  test('resetting takes new data as the starting point', () => {
    const data = sample();
    const tracker = createChangeTracker(data);
    const other = sample();
    other.entries.splice(0, 1);
    tracker.reset(other);
    assert.equal(tracker.apply(other, NOW), false);
    assert.deepEqual(other.deleted, []);
  });

  test('module records are tracked too', () => {
    const data = dataWith();
    const trips = data.moduleData.transport?.trips;
    assert.ok(Array.isArray(trips), 'the transport module has a list of trips');
    const tracker = createChangeTracker(data);
    trips.push({ id: 'trip1', date: '2026-11-01', vehicle: '', from: 'A', to: 'B', km100: 1000, party: '', note: '', createdAt: 1 });
    assert.equal(tracker.apply(data, NOW), true);
    assert.equal(trips[0].updatedAt, NOW);
  });
});

describe('schema 6', () => {
  test('version 5 data is migrated: no change times yet and an empty deleted list', () => {
    const v5 = { ...sample(), schemaVersion: 5 };
    delete v5.deleted;
    const migrated = migrate(v5);
    assert.equal(migrated.schemaVersion, 10);
    assert.deepEqual(migrated.deleted, []);
    const parsed = parseData(v5);
    assert.equal(parsed.entries[0].updatedAt, undefined);
  });

  test('change times and the deleted list survive a read, in every core list', () => {
    const data = sample();
    for (const name of ['contacts', 'entries']) data[name][0].updatedAt = NOW;
    data.deleted.push({ id: 'gone1', at: NOW });
    const parsed = parseData(JSON.parse(JSON.stringify(data)));
    assert.equal(parsed.contacts[0].updatedAt, NOW);
    assert.equal(parsed.entries[0].updatedAt, NOW);
    assert.deepEqual(parsed.deleted, [{ id: 'gone1', at: NOW }]);
  });

  test('invalid change times and deleted entries are refused', () => {
    const bad = (mutate) => {
      const data = sample();
      mutate(data);
      assert.throws(() => parseData(JSON.parse(JSON.stringify(data))), DataError);
    };
    bad((d) => (d.entries[0].updatedAt = 'gisteren'));
    bad((d) => (d.entries[0].updatedAt = -5));
    bad((d) => d.deleted.push({ id: 'x y', at: 1 }));
    bad((d) => d.deleted.push({ id: 'gone1', at: 'nu' }));
    bad((d) => d.deleted.push('gone1'));
  });

  test('the same id deleted twice is kept once, with the later time', () => {
    const data = sample();
    data.deleted.push({ id: 'gone1', at: 5 }, { id: 'gone1', at: 9 });
    assert.deepEqual(parseData(JSON.parse(JSON.stringify(data))).deleted, [{ id: 'gone1', at: 9 }]);
  });
});
