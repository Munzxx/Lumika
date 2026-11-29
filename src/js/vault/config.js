// What this device remembers about the vault: which way data is kept, where the vault is, and the highest
// revision seen. No passwords, keys or data. Every read and write is guarded because browsers can block storage.

import { DEFAULT_IDLE_LOCK_MINUTES, IDLE_LOCK_KEY, LEGACY_STORAGE_KEY, MODE_KEY, STORAGE_KEY, VAULT_CONFIG_KEY } from '../constants.js';

const local = () => {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
};

function read(key) {
  try {
    return local()?.getItem(key) ?? null;
  } catch {
    return null;
  }
}

function write(key, value) {
  try {
    local()?.setItem(key, value);
    return true;
  } catch {
    return false;
  }
}

function remove(key) {
  try {
    local()?.removeItem(key);
  } catch {
    // nothing to do
  }
}

/** 'browser', 'vault' or null (not chosen yet). */
export function readMode() {
  const mode = read(MODE_KEY);
  return mode === 'browser' || mode === 'vault' ? mode : null;
}

export const writeMode = (mode) => write(MODE_KEY, mode);

/** @returns {{where: 'drive'|'file', lastSeenRev: number}|null} */
export function readVaultConfig() {
  try {
    const config = JSON.parse(read(VAULT_CONFIG_KEY) ?? 'null');
    if (config && (config.where === 'drive' || config.where === 'file')) {
      return { where: config.where, lastSeenRev: Number.isSafeInteger(config.lastSeenRev) && config.lastSeenRev > 0 ? config.lastSeenRev : 0 };
    }
  } catch {
    // fall through
  }
  return null;
}

export const writeVaultConfig = (config) => write(VAULT_CONFIG_KEY, JSON.stringify({ where: config.where, lastSeenRev: config.lastSeenRev }));

/** True when this browser holds real bookkeeping data from before the vault (unencrypted). */
export function hasLegacyData() {
  for (const key of [STORAGE_KEY, LEGACY_STORAGE_KEY]) {
    const raw = read(key);
    if (!raw) continue;
    try {
      const data = JSON.parse(raw);
      if (data && typeof data === 'object' && (data.setup === true || (Array.isArray(data.entries) && data.entries.length > 0))) return true;
    } catch {
      return true; // unreadable but present: never treat it as empty
    }
  }
  return false;
}

/** Removes the unencrypted copy from this browser. The caller has made sure the data is safe elsewhere. */
export function removeLegacyData() {
  remove(STORAGE_KEY);
  remove(LEGACY_STORAGE_KEY);
}

export function readIdleLockMinutes() {
  const value = Number(read(IDLE_LOCK_KEY));
  return read(IDLE_LOCK_KEY) !== null && Number.isInteger(value) && value >= 0 && value <= 240 ? value : DEFAULT_IDLE_LOCK_MINUTES;
}

export const writeIdleLockMinutes = (minutes) => write(IDLE_LOCK_KEY, String(minutes));

// ---------------------------------------------------------------------------------------------
// The file handle of a vault kept in a file on the PC. A handle can be stored in IndexedDB, not in localStorage.

const DB = 'lumika-vault';
const STORE = 'handles';

function openDb() {
  return new Promise((resolve) => {
    try {
      const request = indexedDB.open(DB, 1);
      request.onupgradeneeded = () => request.result.createObjectStore(STORE);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
      request.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function withHandles(mode, run) {
  const db = await openDb();
  if (!db) return null;
  try {
    return await new Promise((resolve, reject) => {
      const request = run(db.transaction(STORE, mode).objectStore(STORE));
      request.onsuccess = () => resolve(request.result ?? null);
      request.onerror = () => reject(request.error);
    });
  } catch {
    return null;
  } finally {
    db.close();
  }
}

export const saveFileHandle = (handle) => withHandles('readwrite', (store) => store.put(handle, 'vault'));
export const loadFileHandle = () => withHandles('readonly', (store) => store.get('vault'));
export const forgetFileHandle = () => withHandles('readwrite', (store) => store.delete('vault'));
