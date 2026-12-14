// Dates are ISO strings ("2026-11-08") everywhere, so they sort and compare as text.

const ISO = /^(\d{4})-(\d{2})-(\d{2})$/;
const pad = (n) => String(n).padStart(2, '0');

export const daysInMonth = (year, month) => new Date(Date.UTC(year, month, 0)).getUTCDate();

/** True for a real calendar date in ISO notation (rejects 2026-02-30). */
export function isValidIso(value) {
  const match = ISO.exec(String(value));
  if (!match) return false;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  return month >= 1 && month <= 12 && day >= 1 && day <= daysInMonth(year, month);
}

export function parseIso(iso) {
  const match = ISO.exec(iso);
  if (!match) throw new RangeError(`Invalid ISO date: ${iso}`);
  return { year: Number(match[1]), month: Number(match[2]), day: Number(match[3]) };
}

/** Adds whole months and clamps to the end of a shorter month (31 Jan + 1 month is 28 Feb). */
export function addMonths(iso, months) {
  const { year, month, day } = parseIso(iso);
  const total = year * 12 + (month - 1) + months;
  const newYear = Math.floor(total / 12);
  const newMonth = total % 12;
  return `${newYear}-${pad(newMonth + 1)}-${pad(Math.min(day, daysInMonth(newYear, newMonth + 1)))}`;
}

export function addDays(iso, days) {
  const date = new Date(`${iso}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/** Today's date in the local time zone. */
export function todayIso(now = new Date()) {
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

export const yearOf = (iso) => Number(iso.slice(0, 4));
export const monthIndexOf = (iso) => Number(iso.slice(5, 7)) - 1;
export const quarterOf = (iso) => Math.floor(monthIndexOf(iso) / 3);

export function formatDate(iso) {
  if (!iso) return '';
  const date = new Date(`${iso}T00:00:00Z`);
  if (Number.isNaN(date.getTime())) return String(iso);
  return date.toLocaleDateString('nl-NL', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
}

/** A date with the month written out, as printed on an invoice: "9 december 2026". */
export function formatDateLong(iso) {
  if (!ISO.test(String(iso ?? ''))) return '';
  const { year, month, day } = parseIso(iso);
  return `${day} ${monthName(month - 1)} ${year}`;
}

/** Full Dutch month name for a zero-based month index. */
export function monthName(index) {
  return new Date(Date.UTC(2000, index, 1)).toLocaleDateString('nl-NL', { month: 'long', timeZone: 'UTC' });
}
