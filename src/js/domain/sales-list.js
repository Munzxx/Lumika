// The sales overview: the status of a sale, and the actions that work on several sales at once.
// Pure functions of the data, so they can be tested without a screen.

import { todayIso } from '../core/dates.js';
import { buildCsv, csvMoney, csvText } from './csv.js';
import { isOverdue } from './ledger.js';
import { saleAmounts } from './vat.js';

/** 'paid', 'late' (due date passed) or 'open'. */
export const saleStatus = (entry, today) => (entry.status === 'paid' ? 'paid' : isOverdue(entry, today) ? 'late' : 'open');

export const STATUS_LABELS = { open: 'Openstaand', late: 'Verlopen', paid: 'Betaald' };

/** The sales with these ids, in the order of the list. Ids that no longer exist are skipped. */
export const salesByIds = (data, ids) => {
  const wanted = new Set(ids);
  return data.entries.filter((e) => e.type === 'inc' && wanted.has(e.id));
};

/**
 * Marks sales as paid on `today`. Sales that are already paid are left alone (their paid date stays).
 * @returns {number} how many were changed
 */
export function markPaid(sales, today) {
  let changed = 0;
  for (const sale of sales) {
    if (sale.status === 'paid') continue;
    sale.status = 'paid';
    sale.paidDate = today;
    changed += 1;
  }
  return changed;
}

const CSV_COLUMNS = ['Factuurnummer', 'Kenmerk', 'Factuurdatum', 'Vervaldatum', 'Klant', 'Omschrijving', 'Bedrag excl. btw', 'Btw', 'Bedrag incl. btw', 'Status', 'Betaald op', 'Gemaild op'];

/** A CSV file (semicolons, comma as decimal sign) of these sales. */
export function salesCsv(sales, { kor, today }) {
  const rows = sales.map((e) => {
    const a = saleAmounts(e, kor);
    return [
      e.number ?? '',
      e.invoice?.ref ?? '',
      e.date,
      e.due ?? '',
      e.party,
      e.desc ?? '',
      csvMoney(a.net),
      csvMoney(a.vat),
      csvMoney(a.gross),
      STATUS_LABELS[saleStatus(e, today)],
      e.status === 'paid' ? e.paidDate ?? '' : '',
      e.invoice?.sentAt ? todayIso(new Date(e.invoice.sentAt)) : '',
    ].map((cell, i) => (i >= 6 && i <= 8 ? cell : csvText(cell)));
  });
  return buildCsv([CSV_COLUMNS, ...rows]);
}
