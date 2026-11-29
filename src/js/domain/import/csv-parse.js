// Reads CSV text of any common dialect: comma, semicolon or tab separated, quoted fields that may
// contain separators and line breaks (Shopify notes do), Windows or Unix line endings, optional BOM.
// Also small helpers to find a header row and read cells by column name.

import { MAX_IMPORT_CHARS, MAX_IMPORT_ROWS } from '../../constants.js';

export class ImportError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ImportError';
  }
}

const DELIMITERS = [',', ';', '\t'];

/** Parses `text` with one delimiter. Stops silently after `limit` rows unless `strict`, which throws. */
function parseWith(text, delimiter, limit, strict) {
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;

  const endField = () => {
    row.push(field);
    field = '';
  };
  const endRow = () => {
    endField();
    if (row.length > 1 || row[0] !== '') rows.push(row);
    row = [];
  };

  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (inQuotes) {
      if (char === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += char;
      }
    } else if (char === '"' && field === '') {
      inQuotes = true;
    } else if (char === delimiter) {
      endField();
    } else if (char === '\n') {
      endRow();
    } else if (char === '\r') {
      if (text[i + 1] === '\n') i++;
      endRow();
    } else {
      field += char;
    }
    if (rows.length > limit) {
      if (strict) throw new ImportError(`Het bestand heeft te veel regels (maximaal ${limit})`);
      return rows;
    }
  }
  if (field !== '' || row.length > 0) endRow();
  return rows;
}

/** The delimiter that splits the sample into the most consistent set of columns. */
function detectDelimiter(text) {
  const sample = text.slice(0, 6000);
  let best = ',';
  let bestScore = -1;
  for (const delimiter of DELIMITERS) {
    const lengths = parseWith(sample, delimiter, 300, false).map((r) => r.length);
    const counts = new Map();
    for (const length of lengths) counts.set(length, (counts.get(length) ?? 0) + 1);
    let modal = 0;
    for (const [length, count] of counts) {
      if (count > (counts.get(modal) ?? 0) || (count === counts.get(modal) && length > modal)) modal = length;
    }
    const score = modal >= 3 ? (counts.get(modal) ?? 0) * modal : 0;
    if (score > bestScore) {
      best = delimiter;
      bestScore = score;
    }
  }
  return best;
}

/** @returns {string[][]} rows of cells, empty lines left out */
export function parseCsv(input) {
  if (typeof input !== 'string') throw new ImportError('Het bestand kon niet worden gelezen');
  if (input.length > MAX_IMPORT_CHARS) throw new ImportError('Het bestand is te groot om te importeren');
  const text = input.replace(/^\uFEFF/, '');
  return parseWith(text, detectDelimiter(text), MAX_IMPORT_ROWS, true);
}

/** Lower-cased, trimmed cell text, for comparing column names. */
export const norm = (cell) => String(cell ?? '').trim().toLowerCase();

/** Map of column name (normalised) to column index. The first column with a name wins. */
export function columnMap(header) {
  const map = new Map();
  header.forEach((cell, index) => {
    const name = norm(cell);
    if (!map.has(name)) map.set(name, index);
  });
  return map;
}

/** Finds the header row (within the first rows) that holds every required column name. */
export function findHeader(rows, required, scan = 8) {
  for (let index = 0; index < Math.min(rows.length, scan); index++) {
    const names = rows[index].map(norm);
    if (required.every((name) => names.includes(name))) return { index, columns: columnMap(rows[index]), header: rows[index] };
  }
  return null;
}

/** A reader that returns the trimmed text of a named column of a row, or '' when it is missing. */
export function cellReader(columns) {
  return (row, name) => {
    const index = columns.get(name);
    return index === undefined ? '' : String(row[index] ?? '').trim();
  };
}
