import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { CORRUPT_STORAGE_KEY, LEGACY_STORAGE_KEY, MAX_BACKUP_CHARS, STORAGE_KEY } from '../../src/js/constants.js';
import { buildBackup, parseBackup } from '../../src/js/store/backup.js';
import { DataError } from '../../src/js/store/readers.js';
import { createMemoryStorage, createStore } from '../../src/js/store/store.js';
import { dataWith, expense, sale } from './helpers.js';

const sample = () => dataWith({ entries: [sale({ amount: 4995 }), expense()] });

describe('backup', () => {
  test('a backup restores to identical data', () => {
    const data = sample();
    assert.deepEqual(parseBackup(buildBackup(data)), data);
  });
  test('the file says what it is', () => {
    const file = JSON.parse(buildBackup(sample(), new Date('2026-11-08T10:00:00Z')));
    assert.equal(file.app, 'lumika');
    assert.equal(file.schemaVersion, 10);
    assert.equal(file.exportedAt, '2026-11-08T10:00:00.000Z');
    assert.ok(file.appVersion);
  });
  test('a version 1 backup is converted', () => {
    const legacy = JSON.stringify({
      app: 'lumika',
      v: 1,
      exported: '2026-10-01T00:00:00Z',
      data: {
        v: 1,
        setup: true,
        company: { name: 'X', modules: { uren: false, webshop: false, verhuur: false, transport: false } },
        contacts: [],
        entries: [{ id: 'a', type: 'inc', date: '2026-01-05', party: '', desc: '', amount: 19.99, vatRate: 21, status: 'open', x: {} }],
        recurring: [],
        rentals: [],
        vehicles: [],
      },
    });
    assert.equal(parseBackup(legacy).entries[0].amount, 1999);
  });
  const refused = [
    ['text that is not JSON', 'hallo'],
    ['JSON of another app', JSON.stringify({ app: 'kasboek', data: {} })],
    ['a missing data section', JSON.stringify({ app: 'lumika' })],
    ['a list instead of an object', '[]'],
    ['a file that is too large', ' '.repeat(MAX_BACKUP_CHARS + 1)],
    ['data from a newer version', JSON.stringify({ app: 'lumika', data: { schemaVersion: 11 } })],
    ['an entry with a bad date', JSON.stringify({ app: 'lumika', data: { ...sample(), entries: [{ ...sale(), date: 'gisteren' }] } })],
  ];
  for (const [label, text] of refused) {
    test(`refuses ${label}`, () => assert.throws(() => parseBackup(text), DataError));
  }
});

describe('store', () => {
  test('starts empty', () => {
    const store = createStore(createMemoryStorage());
    store.load();
    assert.equal(store.status, 'empty');
    assert.equal(store.data.setup, false);
  });
  test('saves and loads', () => {
    const storage = createMemoryStorage();
    const first = createStore(storage);
    first.load();
    first.replace(sample());
    const second = createStore(storage);
    second.load();
    assert.equal(second.status, 'ok');
    assert.deepEqual(second.data, first.data);
    assert.equal(second.data.entries.length, 2);
  });
  test('data of the first version is migrated and the old key is left alone', () => {
    const old = { v: 1, setup: true, company: {}, contacts: [], entries: [{ id: 'a', type: 'inc', date: '2026-01-05', amount: 10.5, vatRate: 21, status: 'open', x: {} }], recurring: [], rentals: [], vehicles: [] };
    const storage = createMemoryStorage({ [LEGACY_STORAGE_KEY]: JSON.stringify(old) });
    const store = createStore(storage);
    store.load();
    assert.equal(store.status, 'migrated');
    assert.equal(store.data.entries[0].amount, 1050);
    assert.ok(storage.getItem(STORAGE_KEY), 'migrated data is stored under the new key');
    assert.equal(JSON.parse(storage.getItem(LEGACY_STORAGE_KEY)).v, 1);
  });
  test('unreadable data is kept aside and the app starts empty', () => {
    const storage = createMemoryStorage({ [STORAGE_KEY]: '{kapot' });
    const store = createStore(storage);
    store.load();
    assert.equal(store.status, 'corrupt');
    assert.equal(store.data.setup, false);
    assert.equal(storage.getItem(CORRUPT_STORAGE_KEY), '{kapot');
  });
  test('invalid data is also kept aside, not silently repaired', () => {
    const bad = JSON.stringify({ ...sample(), entries: [{ ...sale(), amount: 1.5 }] });
    const storage = createMemoryStorage({ [STORAGE_KEY]: bad });
    const store = createStore(storage);
    store.load();
    assert.equal(store.status, 'corrupt');
    assert.equal(storage.getItem(CORRUPT_STORAGE_KEY), bad);
  });
  test('an earlier corrupt copy is never overwritten', () => {
    const storage = createMemoryStorage({ [STORAGE_KEY]: 'tweede', [CORRUPT_STORAGE_KEY]: 'eerste' });
    createStore(storage).load();
    assert.equal(storage.getItem(CORRUPT_STORAGE_KEY), 'eerste');
  });
  test('without storage the store works in memory and says it is not persistent', () => {
    const store = createStore(null);
    store.load();
    assert.equal(store.persistent, false);
    assert.equal(store.save(), false);
  });
  test('a full or blocked storage is reported on save', () => {
    const storage = { getItem: () => null, setItem: () => { throw new Error('quota'); }, removeItem: () => {} };
    const store = createStore(storage);
    store.load();
    assert.equal(store.save(), false);
    assert.equal(store.persistent, false);
  });
  test('wipe resets to empty data', () => {
    const store = createStore(createMemoryStorage());
    store.load();
    store.replace(sample());
    store.wipe();
    assert.equal(store.data.entries.length, 0);
    assert.equal(store.data.setup, false);
  });
});
