import { newId } from '../core/ids.js';

/** Adds a contact for a name seen on a booking, or widens an existing one to "beide". */
export function ensureContact(data, name, type) {
  const clean = String(name ?? '').trim();
  if (!clean) return;
  const lower = clean.toLowerCase();
  const existing = data.contacts.find((c) => c.name.toLowerCase() === lower);
  if (!existing) {
    data.contacts.push({ id: newId(), name: clean, type, kvk: '', btw: '', email: '', note: '' });
  } else if (existing.type !== type && existing.type !== 'beide') {
    existing.type = 'beide';
  }
}
