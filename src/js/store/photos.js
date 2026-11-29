// The photo store: receipt photos live in IndexedDB (localStorage is far too small), keyed by the id
// of their receipt. When IndexedDB is not available (private window, some embedded views) photos are
// kept in memory for this visit only; `photosPersistent()` tells the interface so it can warn.

import { PHOTO_QUOTA_WARNING } from '../constants.js';

const DB_NAME = 'lumika-photos';
const STORE = 'photos';

const memory = new Map(); // id -> {type, bytes}
let dbPromise = null;
let persistent = false;

function openDb() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve) => {
    try {
      if (typeof indexedDB === 'undefined') return resolve(null);
      const request = indexedDB.open(DB_NAME, 1);
      request.onupgradeneeded = () => request.result.createObjectStore(STORE, { keyPath: 'id' });
      request.onsuccess = () => {
        persistent = true;
        resolve(request.result);
      };
      request.onerror = () => resolve(null);
      request.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return dbPromise;
}

const wrap = (request) =>
  new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });

async function withStore(mode, run) {
  const db = await openDb();
  if (!db) return null;
  return run(db.transaction(STORE, mode).objectStore(STORE));
}

/** True once photos are really kept in the browser (not only in memory). Call after the first use. */
export const photosPersistent = () => persistent;

/** Opens the store early so `photosPersistent()` is meaningful. */
export const initPhotos = () => openDb().then(() => persistent);

/** @param {string} id receipt id @param {Blob} blob */
export async function putPhoto(id, blob) {
  const record = { id, type: blob.type || 'image/jpeg', bytes: await blob.arrayBuffer() };
  const stored = await withStore('readwrite', (store) => wrap(store.put(record)));
  if (stored === null) memory.set(id, record);
}

/** @returns {Promise<Blob|null>} */
export async function getPhoto(id) {
  const record = (await withStore('readonly', (store) => wrap(store.get(id)))) ?? memory.get(id);
  return record ? new Blob([record.bytes], { type: record.type }) : null;
}

export async function hasPhoto(id) {
  return (await getPhoto(id)) !== null;
}

export async function deletePhoto(id) {
  memory.delete(id);
  await withStore('readwrite', (store) => wrap(store.delete(id)));
}

export async function photoIds() {
  const keys = await withStore('readonly', (store) => wrap(store.getAllKeys()));
  return [...new Set([...(keys ?? []), ...memory.keys()])];
}

/** Removes every photo whose id is not in `keep`. */
export async function pruneToIds(keep) {
  const wanted = new Set(keep);
  for (const id of await photoIds()) if (!wanted.has(id)) await deletePhoto(id);
}

export async function clearPhotos() {
  memory.clear();
  await withStore('readwrite', (store) => wrap(store.clear()));
}

/** Used and available browser storage, or null when the browser does not say. */
export async function storageUsage() {
  try {
    const estimate = await navigator.storage?.estimate?.();
    if (!estimate?.quota) return null;
    return { usage: estimate.usage ?? 0, quota: estimate.quota, nearlyFull: (estimate.usage ?? 0) / estimate.quota >= PHOTO_QUOTA_WARNING };
  } catch {
    return null;
  }
}

/** Blob to a data URL, for the backup file. */
export const blobToDataUrl = (blob) =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });

/** Data URL (as written by blobToDataUrl) back to a Blob. */
export function dataUrlToBlob(url) {
  const comma = url.indexOf(',');
  const type = /^data:([^;,]+)/.exec(url)?.[1] ?? 'image/jpeg';
  const binary = atob(url.slice(comma + 1));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new Blob([bytes], { type });
}
