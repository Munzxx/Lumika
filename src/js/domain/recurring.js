// Recurring bookings (subscriptions, rent). A recurring item produces bookings on a fixed schedule:
// booking number k is on start + step * k months. `k` is the next number to create and `last`
// the date of the last created booking, so running the generator twice never duplicates a booking.

import {
  MAX_TEXT,
  RECURRING_HARD_LIMIT,
  RECURRING_CONFIRM_THRESHOLD,
  RECURRING_STEPS,
} from '../constants.js';
import { addDays, addMonths, monthName, parseIso } from '../core/dates.js';
import { nowMs } from '../core/clock.js';
import { newId } from '../core/ids.js';
import { nextInvoiceNumber } from './numbering.js';

export const sequenceDate = (item, k) => addMonths(item.start, RECURRING_STEPS[item.every] * k);

/**
 * Points `k` at the first booking after `last`, used when the schedule changes. A date in the same
 * month as `last` counts as already booked, so changing the day of the month never books a month twice.
 */
export function resetNext(item) {
  let k = 0;
  while (item.last && sequenceDate(item, k).slice(0, 7) <= item.last.slice(0, 7) && k < 2000) k++;
  item.k = k;
}

/** Replaces {maand} and {jaar} in a description. */
export function fillTokens(text, date) {
  const { year, month } = parseIso(date);
  return String(text ?? '')
    .replace(/\{maand\}/g, monthName(month - 1))
    .replace(/\{jaar\}/g, String(year))
    .replace(/\s+/g, ' ')
    .trim();
}

/** Dates up to today (and the end date) that have no booking yet. Capped at `limit`. */
export function dueDates(item, today, limit = RECURRING_HARD_LIMIT + 1) {
  const dates = [];
  for (let k = item.k; dates.length < limit; k++) {
    const date = sequenceDate(item, k);
    if (date > today || (item.end && date > item.end)) break;
    dates.push(date);
  }
  return dates;
}

/** Creates one booking from a recurring item. */
export function createFromRecurring(data, item, date) {
  const base = {
    id: newId(),
    date,
    party: item.party,
    desc: fillTokens(item.desc, date).slice(0, MAX_TEXT.description),
    amount: item.amount,
    vatRate: item.vatRate,
    recurringId: item.id,
    createdAt: nowMs(),
    x: { ...item.x },
  };
  if (item.kind === 'inc') {
    const entry = { ...base, type: 'inc', status: 'open', paidDate: '', due: addDays(date, data.company.payDays), number: '' };
    if (data.company.autoNumber) entry.number = nextInvoiceNumber(data, parseIso(date).year);
    data.entries.push(entry);
  } else {
    data.entries.push({ ...base, type: 'exp', cat: item.cat, bizPct: item.bizPct, receipt: false, auto: true });
  }
}

/** Creates every due booking of one item, at most `max`. Returns how many were created. */
export function generateFor(data, item, today, max = RECURRING_HARD_LIMIT) {
  let created = 0;
  for (const date of dueDates(item, today, max)) {
    createFromRecurring(data, item, date);
    item.last = date;
    item.k += 1;
    created += 1;
  }
  return created;
}

/** What is waiting to be created, per item. */
export function planDue(data, today) {
  const plan = [];
  for (const item of data.recurring) {
    const dates = dueDates(item, today);
    if (dates.length > 0) plan.push({ id: item.id, count: dates.length, first: dates[0], last: dates[dates.length - 1] });
  }
  return plan;
}

/**
 * Runs when the app opens. Items with a normal number of waiting bookings are created at once;
 * items with more than the threshold are held back until the person confirms.
 * @returns {{created: number, held: {id: string, count: number, first: string, last: string}[]}}
 */
export function autoGenerate(data, today) {
  const held = [];
  const queue = [];
  for (const entry of planDue(data, today)) {
    const item = data.recurring.find((r) => r.id === entry.id);
    if (entry.count > RECURRING_CONFIRM_THRESHOLD) held.push(entry);
    else for (const date of dueDates(item, today, RECURRING_HARD_LIMIT)) queue.push({ item, date });
  }
  // Oldest first across all items, so automatic invoice numbers follow the invoice dates.
  queue.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  for (const { item, date } of queue) {
    createFromRecurring(data, item, date);
    item.last = date;
    item.k += 1;
  }
  return { created: queue.length, held };
}

/** What saving this item would create right now: how many bookings, from which date to which. */
export function previewDue(item, today) {
  const dates = dueDates(item, today);
  return { count: dates.length, first: dates[0] ?? '', last: dates[dates.length - 1] ?? '' };
}
