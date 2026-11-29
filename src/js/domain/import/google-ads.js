// Google Ads "Billing activity report" (Billing > Transactions > download). Rows of type Campaigns
// are the daily costs, rows of type Payments are what was paid to Google. A payment is never a cost:
// the cost is what the campaigns used. Only the English report is read.

import { fnv1a } from '../../core/hash.js';
import { cellReader, findHeader, ImportError } from './csv-parse.js';
import { parseEnglishDate, parseEnglishPeriod } from './dates.js';
import { parseOptionalAmount } from './amounts.js';

/**
 * @returns {{period: {from: string, to: string}|null,
 *   days: {date: string, net: number}[],
 *   payments: {key: string, date: string, amount: number, label: string}[],
 *   issues: string[]}}
 *   net = costs plus credits (credits are negative). amount of a payment is positive.
 */
export function parseGoogleAds(rows) {
  const header = findHeader(rows, ['date', 'type', 'description', 'costs', 'credits'], 12);
  if (!header) throw new ImportError('Dit is geen Google Ads-factureringsrapport (in het Engels)');
  const get = cellReader(header.columns);
  let period = null;
  for (const row of rows.slice(0, header.index)) period ??= parseEnglishPeriod(row.join(' '));

  const days = [];
  const payments = [];
  const issues = [];
  const seen = new Map();

  for (const row of rows.slice(header.index + 1)) {
    const dateText = get(row, 'date');
    const typeText = get(row, 'type');
    if (dateText === '' && typeText === '') continue;
    const date = parseEnglishDate(dateText);
    const costs = parseOptionalAmount(get(row, 'costs'));
    const credits = parseOptionalAmount(get(row, 'credits'));
    if (date === '' || Number.isNaN(costs) || Number.isNaN(credits)) {
      issues.push(`Regel "${dateText} ${typeText}": datum of bedrag is niet leesbaar en is overgeslagen`);
      continue;
    }
    const type = typeText.toLowerCase();
    if (type === 'campaigns') {
      days.push({ date, net: costs + credits });
    } else if (type === 'payments') {
      const description = get(row, 'description');
      const amount = -credits;
      if (amount <= 0 || costs !== 0) {
        issues.push(`Betaling van ${dateText} heeft een onverwacht bedrag en is overgeslagen`);
        continue;
      }
      // Keep only the kind of payment, never the account or e-mail address that follows the bullets.
      const label = description.split('\u2022')[0].replace(/[\s.:]+$/, '').trim() || 'Betaling';
      const id = /\.\s*([A-Z0-9]{8,14})\s*$/.exec(description)?.[1];
      let key;
      if (id) {
        key = `gads:pay:${id}`;
      } else {
        const base = `${date}:${amount}:${fnv1a(description)}`;
        const n = (seen.get(base) ?? 0) + 1;
        seen.set(base, n);
        key = `gads:pay:${base}:${n}`;
      }
      payments.push({ key, date, amount, label });
    } else {
      issues.push(`Regel van ${dateText}: soort "${typeText}" wordt niet verwerkt (kosten ${costs / 100}, tegoed ${credits / 100})`);
    }
  }
  return { period, days, payments, issues };
}
