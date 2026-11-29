// Persistence in the browser's localStorage. The storage object is injected, so tests use an
// in-memory one and the app falls back to memory when the browser blocks storage.

import { CORRUPT_STORAGE_KEY, LEGACY_STORAGE_KEY, STORAGE_KEY } from '../constants.js';
import { createChangeTracker } from './changes.js';
import { DataError } from './readers.js';
import { defaultData, parseData } from './schema.js';

/** Minimal storage that lives only in memory. */
export function createMemoryStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => void map.set(key, String(value)),
    removeItem: (key) => void map.delete(key),
  };
}

/** The browser's localStorage when it works, otherwise null. */
export function browserStorage() {
  try {
    const storage = globalThis.localStorage;
    const probe = 'lumika.probe';
    storage.setItem(probe, '1');
    storage.removeItem(probe);
    return storage;
  } catch {
    return null;
  }
}

/**
 * The app's data and where it is kept. Three ways to keep it:
 *  - localStorage (`storage` given): the original way, unencrypted, in this browser;
 *  - a vault (`configure({ sink })`): every save is handed to `sink.queue(data)`, which writes the encrypted
 *    file in the background; nothing is written to the browser;
 *  - nowhere (`storage` null and no sink): the data lives only until the page is closed (the example data).
 *
 * @param {object|null} storage localStorage or a stand-in
 * @param {{now?: () => number}} [options] `now` is the clock used to stamp changed records
 * @returns {{
 *   data: object,
 *   persistent: boolean,
 *   status: 'empty'|'ok'|'migrated'|'corrupt',
 *   mode: 'browser'|'vault'|'memory',
 *   load(): void, save(): boolean, replace(data: object): void, wipe(): void,
 *   configure(options: {storage?: object|null, sink?: object|null}): void,
 *   setData(data: object, status?: string): void
 * }}
 */
export function createStore(storage, { now = Date.now } = {}) {
  let sink = null;
  const tracker = createChangeTracker(defaultData());
  const store = {
    data: defaultData(),
    persistent: storage !== null,
    status: 'empty',
    mode: storage ? 'browser' : 'memory',

    /** Chooses where data is kept. Used once at start-up, after the person has chosen. */
    configure(options) {
      if ('storage' in options) storage = options.storage;
      if ('sink' in options) sink = options.sink;
      store.mode = sink ? 'vault' : storage ? 'browser' : 'memory';
      store.persistent = store.mode !== 'memory' || storage !== null;
    },

    /** Takes data that was read elsewhere (the vault) as the current data, without saving it again. */
    setData(data, status = 'ok') {
      store.data = data;
      store.status = status;
      tracker.reset(data);
    },

    /** Reads stored data. Unreadable data is kept under a separate key, never overwritten or lost. */
    load() {
      store.data = defaultData();
      store.status = 'empty';
      tracker.reset(store.data);
      if (!storage) return;
      try {
        const current = storage.getItem(STORAGE_KEY);
        const source = current ?? storage.getItem(LEGACY_STORAGE_KEY);
        if (source === null) return;
        store.data = parseData(JSON.parse(source));
        tracker.reset(store.data);
        store.status = current === null ? 'migrated' : 'ok';
        if (current === null) store.save();
      } catch (error) {
        store.data = defaultData();
        tracker.reset(store.data);
        store.status = 'corrupt';
        keepCorrupt(storage);
        if (!(error instanceof DataError) && !(error instanceof SyntaxError)) throw error;
      }
    },

    /** Stamps what changed, then writes the data. Returns false when the browser refuses (full or blocked storage). */
    save() {
      tracker.apply(store.data, now());
      if (sink) {
        sink.queue(store.data);
        return true;
      }
      if (!storage) return false;
      try {
        storage.setItem(STORAGE_KEY, JSON.stringify(store.data));
        store.persistent = true;
        return true;
      } catch {
        store.persistent = false;
        return false;
      }
    },

    replace(data) {
      store.data = data;
      tracker.reset(data);
      store.save();
    },

    wipe() {
      store.replace(defaultData());
    },
  };
  return store;
}

/** Keeps the unreadable text. The first copy uses the plain key, later ones a timestamped key, so no copy is ever overwritten. */
function keepCorrupt(storage) {
  try {
    const raw = storage.getItem(STORAGE_KEY) ?? storage.getItem(LEGACY_STORAGE_KEY);
    if (raw === null) return;
    let key = CORRUPT_STORAGE_KEY;
    if (storage.getItem(key) !== null) {
      if (storage.getItem(key) === raw) return;
      key = `${CORRUPT_STORAGE_KEY}.${Date.now()}`;
    }
    storage.setItem(key, raw);
  } catch {
    // Nothing more can be done when storage itself fails.
  }
}
