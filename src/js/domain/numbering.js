// Invoice numbers. The format is set in the settings: text with {jaar} (the year, four digits) and {nr} (a running number),
// for example {jaar}-{nr} gives 2026-0007. Numbers go up by one per year, or over all years when the format has no {jaar}.

export const DEFAULT_NUMBER_FORMAT = '{jaar}-{nr}';
export const NUMBER_DIGITS = { min: 1, max: 8, default: 4 };
const LITERAL = /^[A-Za-z0-9._/-]*$/;

/** Splits a format into its parts: literal text, 'year' and 'nr'. Returns null when the format is not valid. */
function parseFormat(format) {
  const parts = [];
  for (const piece of String(format).split(/(\{[^{}]*\})/)) {
    if (piece === '') continue;
    if (piece === '{jaar}') parts.push({ field: 'year' });
    else if (piece === '{nr}') parts.push({ field: 'nr' });
    else if (/[{}]/.test(piece) || !LITERAL.test(piece)) return null;
    else parts.push({ text: piece });
  }
  const count = (field) => parts.filter((p) => p.field === field).length;
  return count('nr') === 1 && count('year') <= 1 ? parts : null;
}

/** The problem with a format in Dutch, or '' when it can be used. */
export function formatProblem(format, digits = NUMBER_DIGITS.default) {
  if (String(format).trim() === '') return 'Vul een nummerformaat in, bijvoorbeeld {jaar}-{nr}.';
  const parts = parseFormat(format);
  if (!parts) return 'Het nummerformaat moet {nr} één keer bevatten, mag {jaar} één keer bevatten en verder alleen letters, cijfers en . - _ /.';
  const length = parts.reduce((n, p) => n + (p.text ? p.text.length : p.field === 'year' ? 4 : digits), 0);
  return length > 30 ? 'Het nummer wordt te lang (maximaal 30 tekens).' : '';
}

const escapeRegex = (text) => text.replace(/[.*+?^${}()|[\]\\/-]/g, '\\$&');

/**
 * The next number for a year: one higher than the highest used (in that year, when the format has {jaar}), but at least
 * `start` when `start` was set for this year (handy when switching from another program mid-year).
 * @param {object[]} entries stored entries
 * @param {number} year the year of the invoice
 * @param {{format?: string, digits?: number, start?: number, startYear?: number}} [options]
 */
export function nextNumber(entries, year, { format = DEFAULT_NUMBER_FORMAT, digits = NUMBER_DIGITS.default, start = 1, startYear = 0 } = {}) {
  const parts = parseFormat(format) ?? parseFormat(DEFAULT_NUMBER_FORMAT);
  const pattern = new RegExp(`^${parts.map((p) => (p.text ? escapeRegex(p.text) : p.field === 'year' ? '(\\d{4})' : '(\\d+)')).join('')}$`);
  const hasYear = parts.some((p) => p.field === 'year');
  const yearFirst = hasYear && parts.findIndex((p) => p.field === 'year') < parts.findIndex((p) => p.field === 'nr');
  let highest = 0;
  for (const entry of entries) {
    if (entry.type !== 'inc' || !entry.number) continue;
    const match = pattern.exec(entry.number);
    if (!match) continue;
    const [first, second] = match.slice(1);
    const entryYear = hasYear ? Number(yearFirst ? first : second) : 0;
    const nr = Number(hasYear ? (yearFirst ? second : first) : first);
    if (hasYear && entryYear !== year) continue;
    highest = Math.max(highest, nr);
  }
  const next = Math.max(highest + 1, startYear === year ? start : 1);
  const sequence = String(next).padStart(digits, '0');
  return parts.map((p) => (p.text ?? (p.field === 'year' ? String(year) : sequence))).join('');
}

/** The next number according to the settings of the company. */
export const nextInvoiceNumber = (data, year) => {
  const c = data.company;
  return nextNumber(data.entries, year, { format: c.numberFormat, digits: c.numberDigits, start: c.numberStart, startYear: c.numberStartYear });
};
