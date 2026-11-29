// Shopify "Orders" export (Orders > Export). One order can span several rows, one per product; only
// the first row carries the order totals. Only what bookkeeping needs is read. Names, addresses and
// e-mail addresses of customers are never copied out of the file.

import { cellReader, findHeader, ImportError } from './csv-parse.js';
import { isoPrefix } from './dates.js';
import { parseExportAmount, parseOptionalAmount } from './amounts.js';

export const EU_COUNTRIES = new Set([
  'AT', 'BE', 'BG', 'CY', 'CZ', 'DE', 'DK', 'EE', 'ES', 'FI', 'FR', 'GR', 'HR', 'HU', 'IE', 'IT', 'LT', 'LU', 'LV', 'MT', 'PL', 'PT', 'RO', 'SE', 'SI', 'SK',
]);

/** Webshop module region of a country code: NL, EU (other EU countries), WORLD, or '' when unknown. */
export function regionOf(country) {
  if (!/^[A-Z]{2}$/.test(country)) return '';
  if (country === 'NL') return 'NL';
  return EU_COUNTRIES.has(country) ? 'EU' : 'WORLD';
}

const orderNumber = (name) => Number(/(\d+)/.exec(name)?.[1] ?? 0);

/**
 * @returns {{orders: {name: string, date: string, paidDate: string, status: string, cancelled: boolean,
 *   total: number, taxes: number, refunded: number, method: string, reference: string, country: string}[], issues: string[]}}
 */
export function parseShopifyOrders(rows) {
  const header = findHeader(rows, ['name', 'financial status', 'total', 'payment reference']);
  if (!header) throw new ImportError('Dit is geen Shopify-bestellingenexport');
  const get = cellReader(header.columns);
  const orders = new Map();
  const issues = [];

  for (const row of rows.slice(header.index + 1)) {
    const name = get(row, 'name');
    if (name === '' || orders.has(name)) continue; // an empty line, or one more product of an order already read
    if (get(row, 'financial status') === '' && get(row, 'total') === '') {
      issues.push(`Bestelling ${name}: geen regel met de bestelgegevens gevonden`);
      continue;
    }
    const currency = get(row, 'currency');
    if (currency !== '' && currency !== 'EUR') {
      issues.push(`Bestelling ${name}: de valuta ${currency} wordt niet ondersteund`);
      continue;
    }
    const total = parseExportAmount(get(row, 'total'));
    const taxes = parseOptionalAmount(get(row, 'taxes'));
    const refunded = parseOptionalAmount(get(row, 'refunded amount'));
    const date = isoPrefix(get(row, 'created at')) || isoPrefix(get(row, 'paid at'));
    if ([total, taxes, refunded].some(Number.isNaN) || date === '') {
      issues.push(`Bestelling ${name}: bedrag of datum is niet leesbaar`);
      continue;
    }
    const country = (get(row, 'shipping country') || get(row, 'billing country')).toUpperCase();
    orders.set(name, {
      name,
      date,
      paidDate: isoPrefix(get(row, 'paid at')),
      status: get(row, 'financial status').toLowerCase(),
      cancelled: get(row, 'cancelled at') !== '',
      total,
      taxes,
      refunded,
      method: get(row, 'payment method'),
      reference: get(row, 'payment reference'),
      country: /^[A-Z]{2}$/.test(country) ? country : '',
    });
  }
  const list = [...orders.values()].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : orderNumber(a.name) - orderNumber(b.name)));
  return { orders: list, issues };
}
