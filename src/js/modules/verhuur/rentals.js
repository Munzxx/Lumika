// Rentals generate a monthly recurring invoice with the id "rent-<rental id>".

import { RECURRING_HARD_LIMIT } from '../../constants.js';
import { previewDue, resetNext } from '../../domain/recurring.js';
import { grossOf } from '../../domain/ledger.js';
import { yearOf } from '../../core/dates.js';

export const rentalRecurringId = (rental) => `rent-${rental.id}`;

/** The recurring invoice that belongs to a rental. */
function recurringFor(rental) {
  return {
    kind: 'inc',
    party: rental.tenant,
    desc: `Huur ${rental.name} {maand} {jaar}`,
    amount: rental.rent,
    vatRate: rental.vatRate,
    cat: 'Overig',
    bizPct: 100,
    every: 'month',
    start: rental.start,
    end: rental.end,
    module: 'verhuur',
    x: {},
  };
}

/** Creates or updates the recurring invoice of a rental. Rewinds when the first date moved. */
export function syncRental(data, rental) {
  const id = rentalRecurringId(rental);
  const wanted = recurringFor(rental);
  const existing = data.recurring.find((r) => r.id === id);
  if (!existing) {
    const created = { id, k: 0, last: '', ...wanted };
    data.recurring.push(created);
    resetNext(created);
    return;
  }
  const moved = existing.start !== wanted.start;
  Object.assign(existing, wanted);
  if (moved) resetNext(existing);
}

/** What saving this rental would book right now, without changing anything. */
export function previewRental(data, rental, today) {
  const id = rentalRecurringId(rental);
  const existing = data.recurring.find((r) => r.id === id);
  const simulated = existing ? { ...existing } : { id, k: 0, last: '' };
  const moved = !existing || existing.start !== rental.start;
  Object.assign(simulated, recurringFor(rental));
  if (moved) resetNext(simulated);
  const preview = previewDue(simulated, today);
  return { ...preview, tooMany: preview.count > RECURRING_HARD_LIMIT };
}

/** Invoiced, received and outstanding amounts (including btw) of one rental in a year. */
export function rentalStats(data, rental, year, kor) {
  const id = rentalRecurringId(rental);
  const invoices = data.entries.filter((e) => e.type === 'inc' && e.recurringId === id && yearOf(e.date) === year);
  const billed = grossOf(invoices, kor);
  const paid = grossOf(invoices.filter((e) => e.status === 'paid'), kor);
  return { count: invoices.length, billed, paid, open: billed - paid };
}
