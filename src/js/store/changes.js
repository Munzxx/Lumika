// Keeps track of when each record last changed and which records were removed, so that changes made on two
// devices can be merged later (schema 6: `updatedAt` on records, `deleted` in the data).
//
// The rest of the app does not have to know about this. Whenever the store saves, `apply` compares every
// record with the copy it saw last time: a new or different record gets `updatedAt`, a missing one is added
// to `deleted`. Records that did not change are left alone.

import { allModules } from '../modules/registry.js';

export const DELETED_MAX_AGE_MS = 365 * 24 * 3600 * 1000;
const CORE_LISTS = ['contacts', 'entries', 'recurring', 'bankLines', 'importRules', 'receipts', 'vatPayments'];

/** Every list of records in the data that has ids: the core lists and those of the modules. */
export function recordLists(data) {
  const lists = CORE_LISTS.map((name) => data[name]).filter(Array.isArray);
  for (const mod of allModules()) for (const list of mod.collections?.(data) ?? []) if (Array.isArray(list)) lists.push(list);
  return lists;
}

/** The text of a record without its own change time, used to tell whether it changed. */
function signature(record) {
  const rest = { ...record };
  delete rest.updatedAt;
  return JSON.stringify(rest);
}

function snapshot(data) {
  const map = new Map();
  for (const list of recordLists(data)) {
    for (const record of list) if (record && typeof record.id === 'string') map.set(record.id, signature(record));
  }
  return map;
}

export function createChangeTracker(data) {
  let known = snapshot(data);
  return {
    /** Takes the data as it is now as the starting point (after loading, opening or replacing). */
    reset(next) {
      known = snapshot(next);
    },

    /** Stamps what changed since the last call and notes what was removed. Returns true when anything changed. */
    apply(next, now) {
      const current = new Map();
      let changed = false;
      for (const list of recordLists(next)) {
        for (const record of list) {
          if (!record || typeof record.id !== 'string') continue;
          const sig = signature(record);
          current.set(record.id, sig);
          if (known.get(record.id) !== sig) {
            record.updatedAt = now;
            changed = true;
          }
        }
      }
      const deleted = Array.isArray(next.deleted) ? next.deleted : (next.deleted = []);
      for (const id of known.keys()) {
        if (!current.has(id)) {
          const existing = deleted.find((d) => d.id === id);
          if (existing) existing.at = now;
          else deleted.push({ id, at: now });
          changed = true;
        }
      }
      // A record that exists again (restored from a backup, undone) is no longer deleted.
      for (let i = deleted.length - 1; i >= 0; i -= 1) {
        const stale = current.has(deleted[i].id) || deleted[i].at < now - DELETED_MAX_AGE_MS;
        if (stale) {
          deleted.splice(i, 1);
          changed = true;
        }
      }
      known = current;
      return changed;
    },
  };
}
