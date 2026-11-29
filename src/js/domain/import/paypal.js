// PayPal transaction export (Activiteit > Alle transacties > download > CSV), in Dutch or English.
// The file holds everything that happens on the PayPal account, private purchases included, so only
// three kinds of rows are read:
//   - a payment received from a customer (positive gross, a fee, completed),
//   - a refund paid back to a customer (negative, type "Terugbetaling"/"Refund"),
//   - a withdrawal to a bank account (negative, type "opname"/"withdrawal", no fee).
// Everything else (purchases, subscriptions, top-ups from a bank, refunds received) is counted and left
// alone. Names, e-mail addresses, shipping addresses and phone numbers are never read.

import { cellReader, findHeader, ImportError } from './csv-parse.js';
import { parseBankDate } from './dates.js';
import { parseExportAmount, parseOptionalAmount } from './amounts.js';

const DUTCH = { date: 'datum', type: 'type', status: 'status', currency: 'valuta', gross: 'bruto', fee: 'kosten', net: 'net', ref: 'transactiereferentie', original: 'reference txn id' };
const ENGLISH = { date: 'date', type: 'type', status: 'status', currency: 'currency', gross: 'gross', fee: 'fee', net: 'net', ref: 'transaction id', original: 'reference txn id' };

const COMPLETED = new Set(['voltooid', 'completed', 'cleared']);
const REFUND = /terugbetaling|refund/i;
const WITHDRAWAL = /opname|withdrawal/i;

/** Which column names the file uses, or null when it is not a PayPal transaction file. */
function columnNames(rows) {
  for (const names of [DUTCH, ENGLISH]) {
    const header = findHeader(rows, [names.date, names.type, names.gross, names.fee, names.net, names.ref]);
    if (header) return { names, header };
  }
  return null;
}

/**
 * @returns {{payments: {ref: string, date: string, gross: number, fee: number, net: number}[],
 *   refunds: {ref: string, date: string, amount: number, original: string}[],
 *   withdrawals: {ref: string, date: string, amount: number}[],
 *   ignored: number, period: {from: string, to: string} | null, issues: string[]}}
 *   fee is negative or zero (money PayPal kept), net = gross + fee; a withdrawal amount is the positive sum that left PayPal
 */
export function parsePaypalTransactions(rows) {
  const found = columnNames(rows);
  if (!found) throw new ImportError('Dit is geen PayPal-transactiebestand');
  const { names, header } = found;
  const get = cellReader(header.columns);
  const payments = [];
  const refunds = [];
  const withdrawals = [];
  const issues = [];
  let ignored = 0;
  let from = '';
  let to = '';

  for (const row of rows.slice(header.index + 1)) {
    const ref = get(row, names.ref);
    const date = parseBankDate(get(row, names.date));
    if (ref === '' && date === '') continue; // an empty or closing line
    if (date === '') {
      issues.push(`Regel ${ref || '(zonder referentie)'}: de datum is niet leesbaar en de regel is overgeslagen`);
      continue;
    }
    if (!from || date < from) from = date;
    if (!to || date > to) to = date;

    const gross = parseExportAmount(get(row, names.gross));
    const fee = parseOptionalAmount(get(row, names.fee));
    const net = parseExportAmount(get(row, names.net));
    const type = get(row, names.type);
    const completed = COMPLETED.has(get(row, names.status).toLowerCase());
    const euro = ['EUR', ''].includes(get(row, names.currency).toUpperCase());

    const isSale = gross > 0 && fee < 0;
    const isRefund = gross < 0 && REFUND.test(type);
    const isWithdrawal = gross < 0 && WITHDRAWAL.test(type) && fee === 0;
    if (!ref || Number.isNaN(gross) || Number.isNaN(fee) || Number.isNaN(net) || !(isSale || isRefund || isWithdrawal)) {
      ignored++;
      continue;
    }
    if (!completed) {
      if (isSale) issues.push(`Betaling van ${date}: nog niet voltooid, overgeslagen`);
      else ignored++;
      continue;
    }
    if (!euro) {
      if (isSale) issues.push(`Betaling van ${date}: alleen betalingen in euro worden ondersteund`);
      else ignored++;
      continue;
    }

    if (isSale) {
      if (gross + fee !== net) {
        issues.push(`Betaling van ${date}: bruto, kosten en netto kloppen niet bij elkaar, overgeslagen`);
        continue;
      }
      payments.push({ ref, date, gross, fee, net });
    } else if (isRefund) {
      refunds.push({ ref, date, amount: -gross, original: get(row, names.original) });
    } else {
      withdrawals.push({ ref, date, amount: -gross });
    }
  }
  return { payments, refunds, withdrawals, ignored, period: from ? { from, to } : null, issues };
}
