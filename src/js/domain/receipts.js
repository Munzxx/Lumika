// Receipts (photos of bonnen and invoices) and how they relate to expenses. A receipt is stored
// apart from its photo: the data holds the facts, the photo bytes live in the browser's photo store.

import { MAX_TEXT, RECEIPT_MATCH_DAYS } from '../constants.js';
import { todayIso } from '../core/dates.js';
import { nowMs } from '../core/clock.js';
import { newId } from '../core/ids.js';
import { daysBetween } from './import/dates.js';

const cut = (text, max) => String(text ?? '').slice(0, max);

export function newReceipt({ name = '', size = 0 } = {}) {
  return { id: newId(), createdAt: nowMs(), name: cut(name, MAX_TEXT.name), party: '', note: '', size };
}

/** The day a receipt belongs to: the date typed in, otherwise the day the photo was added. */
export const receiptDay = (receipt) => receipt.date || todayIso(new Date(receipt.createdAt));

export const isOpen = (receipt) => !receipt.entryId;

/**
 * Receipts that fit a payment: an equal amount (typed in on the receipt) and a date at most
 * RECEIPT_MATCH_DAYS days away. Without an amount on the receipt nothing is suggested.
 * @param {{amount: number, date: string}} target amount in cents, positive
 */
export function suggestReceipts(receipts, target, days = RECEIPT_MATCH_DAYS) {
  return receipts
    .filter((r) => isOpen(r) && r.amount === target.amount && Math.abs(daysBetween(receiptDay(r), target.date)) <= days)
    .sort((a, b) => Math.abs(daysBetween(receiptDay(a), target.date)) - Math.abs(daysBetween(receiptDay(b), target.date)));
}

/** All open receipts, the suggested ones first, then by closeness of the date. Used to pick one by hand. */
export function rankReceipts(receipts, target) {
  const suggested = new Set(suggestReceipts(receipts, target).map((r) => r.id));
  return receipts
    .filter(isOpen)
    .sort((a, b) => {
      const sa = suggested.has(a.id) ? 0 : 1;
      const sb = suggested.has(b.id) ? 0 : 1;
      if (sa !== sb) return sa - sb;
      return Math.abs(daysBetween(receiptDay(a), target.date)) - Math.abs(daysBetween(receiptDay(b), target.date));
    });
}

/** Expenses without a linked receipt that fit a receipt: equal gross amount and a near date. */
export function suggestExpenses(entries, receipts, receipt, days = RECEIPT_MATCH_DAYS) {
  if (!receipt.amount || !isOpen(receipt)) return [];
  const taken = new Set(receipts.filter((r) => r.entryId).map((r) => r.entryId));
  const day = receiptDay(receipt);
  return entries
    .filter((e) => e.type === 'exp' && !taken.has(e.id) && e.amount === receipt.amount && Math.abs(daysBetween(day, e.date)) <= days)
    .sort((a, b) => Math.abs(daysBetween(day, a.date)) - Math.abs(daysBetween(day, b.date)));
}

/** Links a receipt to an expense and marks the expense as having its bon. Returns false when not possible. */
export function linkReceipt(data, receiptId, entryId) {
  const receipt = data.receipts.find((r) => r.id === receiptId);
  const entry = data.entries.find((e) => e.id === entryId && e.type === 'exp');
  if (!receipt || !entry) return false;
  receipt.entryId = entry.id;
  entry.receipt = true;
  return true;
}

export function unlinkReceipt(data, receiptId) {
  const receipt = data.receipts.find((r) => r.id === receiptId);
  if (receipt) delete receipt.entryId;
}

/** Called when an expense is deleted: its receipts stay, but are open again. */
export function releaseReceipts(data, entryId) {
  for (const receipt of data.receipts) if (receipt.entryId === entryId) delete receipt.entryId;
}

export const receiptsOf = (data, entryId) => data.receipts.filter((r) => r.entryId === entryId);

export function removeReceipt(data, receiptId) {
  const index = data.receipts.findIndex((r) => r.id === receiptId);
  if (index >= 0) data.receipts.splice(index, 1);
}
