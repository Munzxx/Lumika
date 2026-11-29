// Bank statement CSV (bunq, ING and similar). Columns are found by name; when the names are not
// recognised the person picks them. Only date, amount, a counterparty name and a description are
// kept. IBANs are masked at once, so no bank account number ever ends up in Lumika's data.

import { fnv1a } from '../../core/hash.js';
import { norm, ImportError } from './csv-parse.js';
import { parseBankDate } from './dates.js';
import { parseExportAmount } from './amounts.js';

const IBAN = /\b[A-Z]{2}\d{2}[A-Z0-9]{11,30}\b/g;
const IBAN_START = /\b[A-Z]{2}\d{2}[A-Z]{3,4}\b/g; // banks sometimes cut an IBAN short, as in "(NL12ABCD"

const DEBIT_WORDS = new Set(['af', 'debit', 'debet', 'd', 'db']);
const CREDIT_WORDS = new Set(['bij', 'credit', 'c', 'cr']);

export const maskIban = (text) => String(text ?? '').replace(IBAN, '[IBAN]').replace(IBAN_START, '[IBAN]');
const cleanText = (text) => maskIban(text).replace(/\s+/g, ' ').trim();

/** Column indexes (or -1) by purpose. */
export const MAPPING_FIELDS = [
  ['date', 'Datum'],
  ['amount', 'Bedrag'],
  ['direction', 'Af/Bij (alleen als het bedrag zonder teken staat)'],
  ['name', 'Naam van de tegenpartij'],
  ['desc', 'Omschrijving'],
  ['account', 'Eigen rekening (alleen om bestanden uit elkaar te houden)'],
];

const GUESSES = {
  date: [/^(datum|date|boekdatum|transactiedatum|transaction date)$/],
  amount: [/^(bedrag|amount)/],
  direction: [/^(af ?bij|af\/bij|debit\/credit|debet\/credit)$/],
  name: [/^(naam|name|tegenpartij|counterparty name|begunstigde)/],
  desc: [/^(omschrijving|mededelingen|description|notification|betalingskenmerk)$/],
  account: [/^(rekening|account|iban)$/],
};

/** Best guess of the column mapping from the header names. */
export function guessMapping(header) {
  const mapping = {};
  for (const [field, patterns] of Object.entries(GUESSES)) {
    mapping[field] = header.findIndex((cell) => patterns.some((pattern) => pattern.test(norm(cell))));
  }
  return mapping;
}

/** True when the mapping has what is needed: a date, an amount and some text to recognise a line by. */
export const isUsableMapping = (mapping) => mapping.date >= 0 && mapping.amount >= 0 && (mapping.desc >= 0 || mapping.name >= 0);

/** The first row (within the first rows) in which a usable mapping can be guessed, or null. */
export function findBankHeader(rows, scan = 5) {
  for (let index = 0; index < Math.min(rows.length, scan); index++) {
    const mapping = guessMapping(rows[index]);
    if (isUsableMapping(mapping)) return { index, mapping };
  }
  return null;
}

/**
 * @param {string[][]} rows
 * @param {number} headerIndex
 * @param {Record<string, number>} mapping
 * @returns {{lines: {key: string, date: string, amount: number, name: string, desc: string}[], issues: string[]}}
 *   amount is negative for money leaving the account.
 */
export function parseBankLines(rows, headerIndex, mapping) {
  if (!isUsableMapping(mapping)) throw new ImportError('Kies minstens de kolommen voor datum, bedrag en omschrijving of naam');
  const at = (row, field) => (mapping[field] >= 0 ? String(row[mapping[field]] ?? '').trim() : '');
  const lines = [];
  const issues = [];
  const seen = new Map();
  let accountHash = 'x';

  rows.slice(headerIndex + 1).forEach((row, i) => {
    if (row.every((cell) => String(cell).trim() === '')) return;
    if (accountHash === 'x' && at(row, 'account') !== '') accountHash = fnv1a(at(row, 'account'));
    const date = parseBankDate(at(row, 'date'));
    let amount = parseExportAmount(at(row, 'amount'));
    if (mapping.direction >= 0 && !Number.isNaN(amount)) {
      const word = norm(at(row, 'direction'));
      if (DEBIT_WORDS.has(word)) amount = -Math.abs(amount);
      else if (CREDIT_WORDS.has(word)) amount = Math.abs(amount);
      else amount = Number.NaN;
    }
    if (date === '' || Number.isNaN(amount)) {
      issues.push(`Regel ${headerIndex + i + 2}: datum of bedrag is niet leesbaar en is overgeslagen`);
      return;
    }
    const rawName = cleanText(at(row, 'name'));
    const name = rawName === '[IBAN]' ? '' : rawName;
    const desc = cleanText(at(row, 'desc'));
    const base = `${date}|${amount}|${fnv1a(`${name}|${desc}`)}`;
    const n = (seen.get(base) ?? 0) + 1;
    seen.set(base, n);
    lines.push({ key: `bank:${accountHash}:${base}:${n}`, date, amount, name, desc });
  });
  // The account fingerprint is only known once a row with an account was seen; rebuild keys so all rows agree.
  if (accountHash !== 'x') for (const line of lines) line.key = line.key.replace(/^bank:x:/, `bank:${accountHash}:`);
  return { lines, issues };
}
