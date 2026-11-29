// Dates in exported files, converted to ISO strings ("2026-11-07"). Unreadable dates give ''.

import { daysInMonth, isValidIso } from '../../core/dates.js';

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const pad = (n) => String(n).padStart(2, '0');
const checked = (iso) => (isValidIso(iso) ? iso : '');

/** The date at the start of a timestamp such as "2026-11-11 15:54:37 +0100". */
export function isoPrefix(text) {
  const match = /^(\d{4}-\d{2}-\d{2})/.exec(String(text ?? '').trim());
  return match ? checked(match[1]) : '';
}

/** Bank dates: 2026-11-07, 20261107, 07-11-2026 or 07/11/2026 (day first, as in the Netherlands). */
export function parseBankDate(text) {
  const value = String(text ?? '').trim();
  let match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
  if (match) return checked(`${match[1]}-${match[2]}-${match[3]}`);
  match = /^(\d{4})(\d{2})(\d{2})$/.exec(value);
  if (match) return checked(`${match[1]}-${match[2]}-${match[3]}`);
  match = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/.exec(value);
  if (match) return checked(`${match[3]}-${pad(match[2])}-${pad(match[1])}`);
  return '';
}

/** English dates as Google Ads writes them: "Nov 12, 2026" or "November 5, 2026". */
export function parseEnglishDate(text) {
  const match = /^([A-Za-z]{3,9})\.?\s+(\d{1,2}),\s*(\d{4})$/.exec(String(text ?? '').trim());
  if (!match) return '';
  const month = MONTHS.indexOf(match[1].slice(0, 3).toLowerCase());
  return month === -1 ? '' : checked(`${match[3]}-${pad(month + 1)}-${pad(match[2])}`);
}

/** "November 5, 2026 - November 12, 2026" as {from, to}, or null. */
export function parseEnglishPeriod(text) {
  const match = /([A-Za-z]{3,9}\.?\s+\d{1,2},\s*\d{4})\s*[-\u2013]\s*([A-Za-z]{3,9}\.?\s+\d{1,2},\s*\d{4})/.exec(String(text ?? ''));
  if (!match) return null;
  const from = parseEnglishDate(match[1]);
  const to = parseEnglishDate(match[2]);
  return from && to ? { from, to } : null;
}

/** Whole days from date a to date b (negative when b is earlier). */
export const daysBetween = (a, b) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);

/** Last day of a month given as "2026-11". */
export const lastDayOfMonth = (month) => `${month}-${pad(daysInMonth(Number(month.slice(0, 4)), Number(month.slice(5, 7))))}`;
