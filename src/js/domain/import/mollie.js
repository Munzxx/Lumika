// Mollie settlement export (Reports > Settlements > open a settlement > CSV). Each payment row carries
// the Shopify payment reference in its Description, which links it to a Shopify order. Fees are one
// "Withheld fees" row. Consumer names and bank accounts in the file are never read.

import { cellReader, findHeader, ImportError } from './csv-parse.js';
import { isoPrefix } from './dates.js';
import { parseExportAmount, parseOptionalAmount } from './amounts.js';

/**
 * @returns {{settlements: {ref: string, payments: object[], fees: object[], others: object[], total: number}[], issues: string[]}}
 *   payments: {id, date, method, amount, status, description, refunded, settled}
 *   fees: {description, invoice, date, amount} with amount negative (money withheld)
 *   others: {description, date, amount} for rows that are neither payment nor fees
 */
export function parseMollieSettlement(rows) {
  const header = findHeader(rows, ['id', 'description', 'amount', 'settlement amount', 'settlement reference']);
  if (!header) throw new ImportError('Dit is geen Mollie-afrekening');
  const get = cellReader(header.columns);
  const settlements = new Map();
  const issues = [];

  for (const row of rows.slice(header.index + 1)) {
    const ref = get(row, 'settlement reference');
    const description = get(row, 'description');
    if (ref === '') {
      if (description !== '' || get(row, 'id') !== '') issues.push(`Regel "${description || get(row, 'id')}" heeft geen afrekeningsreferentie en is overgeslagen`);
      continue;
    }
    const settled = parseExportAmount(get(row, 'settlement amount'));
    if (Number.isNaN(settled)) {
      issues.push(`Afrekening ${ref}: een bedrag is niet leesbaar (${description || get(row, 'id')})`);
      continue;
    }
    if (!settlements.has(ref)) settlements.set(ref, { ref, payments: [], fees: [], others: [], total: 0 });
    const settlement = settlements.get(ref);
    settlement.total += settled;
    const date = isoPrefix(get(row, 'date'));

    if (get(row, 'id') !== '') {
      const amount = parseExportAmount(get(row, 'amount'));
      const refunded = parseOptionalAmount(get(row, 'amount refunded'));
      if (Number.isNaN(amount) || Number.isNaN(refunded)) {
        issues.push(`Afrekening ${ref}: het bedrag van betaling ${get(row, 'id')} is niet leesbaar`);
        settlement.total -= settled;
        continue;
      }
      settlement.payments.push({ id: get(row, 'id'), date, method: get(row, 'payment method'), amount, status: get(row, 'status'), description, refunded, settled });
    } else if (/^withheld fees/i.test(description)) {
      settlement.fees.push({ description, invoice: /\bMOL-[A-Z0-9.-]+/i.exec(description)?.[0] ?? '', date, amount: settled });
    } else {
      settlement.others.push({ description, date, amount: settled });
    }
  }
  return { settlements: [...settlements.values()], issues };
}
