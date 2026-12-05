// All money in Lumika is an integer number of cents. Never store or add euros as floats.

import { MAX_CENTS } from '../constants.js';

const EUR = new Intl.NumberFormat('nl-NL', { style: 'currency', currency: 'EUR' });
const PLAIN = new Intl.NumberFormat('nl-NL', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const EUR_WHOLE = new Intl.NumberFormat('nl-NL', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 });

/** Rounds half away from zero, so a credit of -2.5 rounds like a sale of 2.5. */
export function roundHalfAway(value) {
  return (value < 0 ? -Math.round(-value) : Math.round(value)) + 0; // "+ 0" turns -0 into 0
}

/**
 * Parses what a person types into whole cents, or NaN when it is not a valid amount.
 * Dutch notation: "1.234,56". A dot followed by exactly three digits is a thousands separator
 * ("1.500" is 1500 euros); a dot followed by one or two digits is a decimal point ("49.95").
 */
export function parseMoney(input) {
  if (input === null || input === undefined) return Number.NaN;
  let text = String(input).trim().replace(/[€\s]/g, '');
  if (text === '') return Number.NaN;

  let sign = 1;
  if (text.startsWith('-')) {
    sign = -1;
    text = text.slice(1);
  } else if (text.startsWith('+')) {
    text = text.slice(1);
  }

  let whole;
  let fraction = '';
  if (text.includes(',')) {
    const parts = text.split(',');
    if (parts.length !== 2) return Number.NaN;
    const [left, right] = parts;
    if (!/^(\d{1,3}(\.\d{3})+|\d+)$/.test(left) || !/^\d{0,2}$/.test(right)) return Number.NaN;
    whole = left.replace(/\./g, '');
    fraction = right;
  } else if (/^\d{1,3}(\.\d{3})+$/.test(text)) {
    whole = text.replace(/\./g, '');
  } else if (/^\d+(\.\d{1,2})?$/.test(text)) {
    [whole, fraction = ''] = text.split('.');
  } else {
    return Number.NaN;
  }

  const cents = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
  if (!Number.isSafeInteger(cents) || cents > MAX_CENTS) return Number.NaN;
  return sign * cents + 0; // "+ 0" turns -0 into 0
}

export function formatMoney(cents) {
  return EUR.format(cents / 100 + 0);
}

/** Cents as a plain number with two decimals and no currency sign, for report tables ('1.234,56'). */
export function formatPlain(cents) {
  return PLAIN.format(cents / 100 + 0);
}

export function formatMoneyWhole(cents) {
  return EUR_WHOLE.format(cents / 100 + 0);
}

/** Cents as text for an input field, for example 123456 becomes "1234,56". */
export function toInputValue(cents) {
  const sign = cents < 0 ? '-' : '';
  const abs = Math.abs(cents);
  return `${sign}${Math.floor(abs / 100)},${String(abs % 100).padStart(2, '0')}`;
}

/** A quantity stored in hundredths (hours, kilometres) as input text, for example 150 becomes "1,5". */
export function toQuantityValue(hundredths) {
  const text = toInputValue(hundredths);
  return text.endsWith(',00') ? text.slice(0, -3) : text.replace(/0$/, '');
}

/** Percentage of an amount, rounded to whole cents. */
export function percentOf(cents, percent) {
  return roundHalfAway((cents * percent) / 100);
}

/** Btw on a net amount. */
export function vatOnNet(net, rate) {
  return percentOf(net, rate);
}

/** The btw contained in a gross amount that already includes it. */
export function vatInGross(gross, rate) {
  return rate === 0 ? 0 : roundHalfAway((gross * rate) / (100 + rate));
}

export function sumOf(items, pick) {
  return items.reduce((total, item) => total + pick(item), 0);
}
