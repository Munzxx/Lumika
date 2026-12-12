// Invoices. An invoice is a sale (type 'inc') that carries an `invoice` with its lines, so it counts in the turnover
// and the btw once and nothing is booked twice. The sale's `amount` is the net total of the lines; the btw is
// worked out from it like for every sale (saleAmounts), so an invoice and the figures in the reports always agree.
// Everything here is plain data in, plain data out: the screen and the PDF both draw from invoiceModel().

import { INVOICE_LIMITS } from '../constants.js';
import { addDays } from '../core/dates.js';
import { roundHalfAway, sumOf } from '../core/money.js';
import { saleAmounts } from './vat.js';

/** Text printed on an invoice of a business that applies the KOR (no btw on the invoice, but this statement). */
export const KOR_STATEMENT = 'Op deze factuur is geen btw berekend: ik pas de kleineondernemersregeling (KOR) toe.';

/** Net amount of one line in cents: quantity (in hundredths) times the unit price, rounded half away from zero. */
export const lineAmount = (line) => roundHalfAway((line.qty100 * line.unit) / 100);

export const invoiceNet = (lines) => sumOf(lines, lineAmount);

/** Parses a quantity such as "2" or "1,5" into hundredths, or NaN when it is not a positive number with up to two decimals. */
export function parseQuantity(input) {
  const text = String(input ?? '').trim().replace(',', '.');
  if (!/^\d{1,6}(\.\d{1,2})?$/.test(text)) return Number.NaN;
  const [whole, fraction = ''] = text.split('.');
  const qty100 = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
  return qty100 >= 1 && qty100 <= INVOICE_LIMITS.qty100 ? qty100 : Number.NaN;
}

/** A quantity in hundredths as shown to people: 100 -> "1", 250 -> "2,5", 125 -> "1,25". */
export function formatQuantity(qty100) {
  const whole = Math.trunc(qty100 / 100);
  const fraction = String(qty100 % 100).padStart(2, '0').replace(/0$/, '');
  return fraction === '' || fraction === '0' ? String(whole) : `${whole},${fraction}`;
}

/**
 * What is still missing for a correct invoice. The tax office wants the name and address of the seller, the btw number
 * (when btw is charged) and the KvK number. Returns the names of the missing fields, in Dutch, for the warning.
 */
export function missingCompanyDetails(company) {
  const missing = [];
  if (!company.name) missing.push('bedrijfsnaam');
  if (!company.street) missing.push('adres');
  if (!company.city) missing.push('postcode en plaats');
  if (!company.kvk) missing.push('KvK-nummer');
  if (!company.kor && !company.btw) missing.push('btw-nummer');
  return missing;
}

/** True for a sale that was made as an invoice, and so has lines to show. */
export const isInvoice = (entry) => entry?.type === 'inc' && Boolean(entry.invoice);

/**
 * Everything printed on an invoice, ready to draw. `entry` is the sale, `data` supplies the seller (the company).
 * Amounts are cents; the quantity is text already.
 */
export function invoiceModel(data, entry) {
  const { company } = data;
  const inv = entry.invoice;
  const amounts = saleAmounts(entry, company.kor);
  const due = entry.due || addDays(entry.date, company.payDays);
  const lines = inv.lines.map((line) => ({ desc: line.desc, quantity: formatQuantity(line.qty100), unit: line.unit, amount: lineAmount(line) }));
  const notes = [];
  if (company.kor) notes.push(KOR_STATEMENT);
  if (inv.note) notes.push(inv.note);
  if (company.invoiceNote) notes.push(company.invoiceNote);
  return {
    number: entry.number,
    date: entry.date,
    delivery: inv.delivery || entry.date,
    due,
    paid: entry.status === 'paid',
    paidDate: entry.paidDate || '',
    seller: { name: company.name, street: company.street, city: company.city, kvk: company.kvk, btw: company.btw, email: company.email, iban: company.iban },
    buyer: { name: entry.party, address: inv.buyer.address, city: inv.buyer.city, email: inv.buyer.email, btw: inv.buyer.btw },
    kor: company.kor,
    lines,
    totals: { net: amounts.net, vat: amounts.vat, gross: amounts.gross, rate: amounts.rate },
    notes,
  };
}

/** The sentence that asks for payment, or says the invoice is paid. */
export function paymentText(model, formatDate) {
  if (model.paid) return model.paidDate ? `Deze factuur is betaald op ${formatDate(model.paidDate)}. Dank u wel!` : 'Deze factuur is betaald. Dank u wel!';
  const to = model.seller.iban ? ` naar ${formatIban(model.seller.iban)}` : '';
  return `Wij verzoeken u het bedrag vóór ${formatDate(model.due)}${to} te betalen onder vermelding van factuurnummer ${model.number}.`;
}

/** The IBAN as groups of four for reading; anything that is not an IBAN is shown as typed. */
export function formatIban(value) {
  const compact = String(value ?? '').replace(/\s+/g, '').toUpperCase();
  return /^[A-Z]{2}\d{2}[A-Z0-9]{8,30}$/.test(compact) ? compact.replace(/(.{4})/g, '$1 ').trim() : String(value ?? '').trim();
}
