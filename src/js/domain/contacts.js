import { newId } from '../core/ids.js';

/**
 * Keeps the address details of a customer on an invoice in the contacts, so the next invoice can fill them in.
 * Only details that were filled in are written, so an empty field never erases what a contact already has.
 */
export function rememberCustomer(data, buyer) {
  ensureContact(data, buyer.name, 'klant');
  const contact = data.contacts.find((c) => c.name.toLowerCase() === buyer.name.trim().toLowerCase());
  if (!contact) return;
  for (const key of ['address', 'city', 'email', 'btw']) if (buyer[key]) contact[key] = buyer[key];
}

/** Adds a contact for a name seen on a booking, or widens an existing one to "beide". */
export function ensureContact(data, name, type) {
  const clean = String(name ?? '').trim();
  if (!clean) return;
  const lower = clean.toLowerCase();
  const existing = data.contacts.find((c) => c.name.toLowerCase() === lower);
  if (!existing) {
    data.contacts.push({ id: newId(), name: clean, type, kvk: '', btw: '', email: '', address: '', city: '', note: '' });
  } else if (existing.type !== type && existing.type !== 'beide') {
    existing.type = 'beide';
  }
}
