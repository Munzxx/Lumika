// Shopify payouts export (Finance > Payouts > Export). One row per payout. A payout with a negative
// total is money Shopify collected from the bank (for example supplier payments of Shopify Collective);
// a positive total is money paid to the bank.

import { cellReader, findHeader, ImportError } from './csv-parse.js';
import { isoPrefix } from './dates.js';
import { parseOptionalAmount } from './amounts.js';

const AMOUNT_COLUMNS = {
  charges: 'charges',
  refunds: 'refunds',
  adjustments: 'adjustments',
  salesTax: 'marketplace sales tax',
  advances: 'advances',
  reserved: 'reserved funds',
  fees: 'fees',
  retried: 'retried amount',
  total: 'total',
};

/**
 * @returns {{payouts: {date: string, status: string, bankReference: string, charges: number, refunds: number,
 *   adjustments: number, salesTax: number, advances: number, reserved: number, fees: number, retried: number, total: number}[], issues: string[]}}
 */
export function parseShopifyPayouts(rows) {
  const header = findHeader(rows, ['payout date', 'status', 'charges', 'total', 'bank reference']);
  if (!header) throw new ImportError('Dit is geen Shopify-uitbetalingenexport');
  const get = cellReader(header.columns);
  const payouts = [];
  const issues = [];

  for (const row of rows.slice(header.index + 1)) {
    const date = isoPrefix(get(row, 'payout date'));
    if (get(row, 'payout date') === '' && get(row, 'total') === '') continue;
    const currency = get(row, 'currency');
    if (currency !== '' && currency !== 'EUR') {
      issues.push(`Uitbetaling ${date || '?'}: de valuta ${currency} wordt niet ondersteund`);
      continue;
    }
    const payout = { date, status: get(row, 'status').toLowerCase(), bankReference: get(row, 'bank reference') };
    for (const [key, column] of Object.entries(AMOUNT_COLUMNS)) payout[key] = parseOptionalAmount(get(row, column));
    if (date === '' || Object.keys(AMOUNT_COLUMNS).some((key) => Number.isNaN(payout[key]))) {
      issues.push(`Uitbetaling ${date || '?'}: datum of bedrag is niet leesbaar`);
      continue;
    }
    payouts.push(payout);
  }
  return { payouts, issues };
}
