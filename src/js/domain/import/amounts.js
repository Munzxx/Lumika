// Amounts in exported files. Banks and payment providers write money in different ways
// ("1234.56", "1.234,56", "-€0.01", "15,00"), so this reader is stricter than the one for typed input:
// anything ambiguous is refused (NaN) instead of guessed.

import { MAX_CENTS } from '../../constants.js';

/**
 * Whole cents from an exported amount, or NaN when it is empty, ambiguous or not an amount.
 * Rules: a currency sign and spaces are ignored; with both "." and "," the one written last is the
 * decimal separator; a single "," followed by 1 or 2 digits is a decimal comma, followed by groups of
 * three digits it is a thousands separator; a "." must be followed by 1 or 2 digits ("1.500" is refused).
 */
export function parseExportAmount(input) {
  let text = String(input ?? '').replace(/[€\s\u00a0]/g, '').replace(/^[\u2212\u2013]/, '-');
  if (text === '' || text === '--') return Number.NaN;

  let sign = 1;
  if (text.startsWith('-')) {
    sign = -1;
    text = text.slice(1);
  } else if (text.startsWith('+')) {
    text = text.slice(1);
  }

  const hasComma = text.includes(',');
  const hasDot = text.includes('.');
  let plain;
  if (hasComma && hasDot) {
    const commaIsDecimal = text.lastIndexOf(',') > text.lastIndexOf('.');
    const [whole, fraction, ...rest] = commaIsDecimal ? text.split(',') : text.split('.');
    if (rest.length > 0) return Number.NaN;
    const groups = commaIsDecimal ? /^\d{1,3}(\.\d{3})+$/ : /^\d{1,3}(,\d{3})+$/;
    if (!groups.test(whole)) return Number.NaN;
    plain = `${whole.replace(/[.,]/g, '')}.${fraction}`;
  } else if (hasComma) {
    if (/^\d{1,3}(,\d{3})+$/.test(text)) plain = text.replace(/,/g, '');
    else if (/^\d+,\d{1,2}$/.test(text)) plain = text.replace(',', '.');
    else return Number.NaN;
  } else {
    plain = text;
  }

  if (!/^\d+(\.\d{1,2})?$/.test(plain)) return Number.NaN;
  const [whole, fraction = ''] = plain.split('.');
  const cents = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
  if (!Number.isSafeInteger(cents) || cents > MAX_CENTS) return Number.NaN;
  return sign * cents + 0; // "+ 0" turns -0 into 0
}

/** Like parseExportAmount, but an empty cell or "--" counts as zero. Other unreadable text stays NaN. */
export function parseOptionalAmount(input) {
  const text = String(input ?? '').trim();
  return text === '' || text === '--' ? 0 : parseExportAmount(text);
}
