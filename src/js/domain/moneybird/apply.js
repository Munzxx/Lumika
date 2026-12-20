// Books a Moneybird plan (see map.js) into the data. Every booking carries the Moneybird key in `src` (bank lines in
// `key`), so loading the same administration again never adds anything twice. Contacts are matched by name.

import { nowMs } from '../../core/clock.js';
import { newId } from '../../core/ids.js';

/** A plan item as an entry: the notes for the person are not part of the data. */
function withoutWarnings(item) {
  const entry = { ...item };
  delete entry.warnings;
  return entry;
}

const CONTACT_FIELDS = ['kvk', 'btw', 'email', 'address', 'city'];

function addContacts(data, contacts) {
  let added = 0;
  let updated = 0;
  for (const item of contacts) {
    const existing = data.contacts.find((c) => c.name.toLowerCase() === item.name.toLowerCase());
    if (!existing) {
      data.contacts.push({ id: newId(), name: item.name, type: item.type, kvk: item.kvk, btw: item.btw, email: item.email, address: item.address, city: item.city, note: '' });
      added += 1;
      continue;
    }
    let changed = false;
    for (const field of CONTACT_FIELDS) {
      if (!existing[field] && item[field]) {
        existing[field] = item[field];
        changed = true;
      }
    }
    if (existing.type !== item.type && existing.type !== 'beide') {
      existing.type = 'beide';
      changed = true;
    }
    if (changed) updated += 1;
  }
  return { added, updated };
}

/** Whether a bank line may be linked to these entries without breaking the rules of the schema. */
function linkable(amount, entries, used) {
  if (entries.length === 0 || entries.some((e) => !e || used.has(e.id))) return false;
  if (amount < 0) return entries.length === 1 && entries[0].type === 'exp';
  return entries.every((e) => e.type === 'inc');
}

/**
 * Adds the plan to `data`. Items whose key is already there are left alone, even if the plan was made before.
 * @returns {{contacts: {added: number, updated: number}, sales: number, expenses: number, bank: number, linked: number}}
 */
export function applyPlan(data, plan) {
  const result = { contacts: addContacts(data, plan.contacts), sales: 0, expenses: 0, bank: 0, linked: 0 };
  const sources = new Set(data.entries.map((e) => e.src).filter(Boolean));
  const numbers = new Set(data.entries.filter((e) => e.type === 'inc' && e.number).map((e) => e.number));

  for (const planned of plan.sales) {
    const item = withoutWarnings(planned);
    if (sources.has(item.src) || numbers.has(item.number)) continue;
    data.entries.push({ id: newId(), createdAt: nowMs(), ...item });
    sources.add(item.src);
    numbers.add(item.number);
    result.sales += 1;
  }
  for (const planned of plan.expenses) {
    const item = withoutWarnings(planned);
    if (sources.has(item.src)) continue;
    data.entries.push({ id: newId(), createdAt: nowMs(), ...item });
    sources.add(item.src);
    result.expenses += 1;
  }

  const keys = new Set(data.bankLines.map((l) => l.key));
  const used = new Set(data.bankLines.flatMap((l) => l.entryIds));
  const bySource = new Map(data.entries.filter((e) => e.src).map((e) => [e.src, e]));
  for (const line of plan.bank) {
    if (keys.has(line.key)) continue;
    keys.add(line.key);
    const entries = line.unresolved ? [] : line.links.map((source) => bySource.get(source));
    const link = linkable(line.amount, entries, used);
    if (link) {
      for (const entry of entries) used.add(entry.id);
      result.linked += 1;
    }
    data.bankLines.push({
      id: newId(),
      key: line.key,
      date: line.date,
      amount: line.amount,
      name: line.name,
      desc: line.desc,
      status: link ? 'linked' : 'open',
      note: '',
      entryIds: link ? entries.map((e) => e.id) : [],
    });
    result.bank += 1;
  }
  return result;
}
