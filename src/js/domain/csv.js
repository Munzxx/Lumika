import { toInputValue, toQuantityValue } from '../core/money.js';

/**
 * Makes one text cell safe for a spreadsheet: quotes it when needed and defuses cells that start with
 * a formula character (=, +, -, @, tab, carriage return) so opening the file cannot run a formula.
 */
export function csvText(value) {
  let text = String(value ?? '');
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[";\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** Money cell, for example 123456 becomes 1234,56. */
export const csvMoney = (cents) => toInputValue(cents);

/** Quantity stored in hundredths (hours, kilometres) as a cell, for example 150 becomes 1,5. */
export const csvQuantity = toQuantityValue;

/** Joins rows of already prepared cells; starts with a byte order mark so Excel reads UTF-8. */
export function buildCsv(rows) {
  return `\uFEFF${rows.map((row) => row.join(';')).join('\r\n')}`;
}

export const CSV_HEADER = [
  'Soort',
  'Datum',
  'Relatie',
  'Omschrijving',
  'Nummer',
  'Bedrag excl. btw',
  'Btw',
  'Bedrag incl. btw',
  'Zakelijk %',
  'Kosten voor winst',
  'Soort kosten of activiteit',
  'Status',
  'Bon bewaard',
  'Uren',
  'Kilometers',
];
