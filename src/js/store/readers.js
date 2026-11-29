// Strict readers for stored and imported data. Each takes the value and a path used in the error
// message, and returns a clean value or throws a DataError. Nothing here trusts its input.

import { MAX_CENTS, MAX_TIMESTAMP } from '../constants.js';
import { isValidIso } from '../core/dates.js';
import { ID_PATTERN } from '../core/ids.js';

const MAX_ITEMS = 100_000;

export class DataError extends Error {
  constructor(message) {
    super(message);
    this.name = 'DataError';
  }
}

const fail = (path, message) => {
  throw new DataError(`${path}: ${message}`);
};

export const isPlainObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

export function readObject(value, path) {
  if (!isPlainObject(value)) fail(path, 'verwacht een object');
  return value;
}

export function readArray(value, path, max = MAX_ITEMS) {
  if (value === undefined) return [];
  if (!Array.isArray(value)) fail(path, 'verwacht een lijst');
  if (value.length > max) fail(path, `te veel items (maximaal ${max})`);
  return value;
}

/** Text with a maximum length. Missing text becomes an empty string. */
export function readString(value, path, max) {
  if (value === undefined || value === null) return '';
  if (typeof value !== 'string') fail(path, 'verwacht tekst');
  if (value.length > max) fail(path, `tekst is langer dan ${max} tekens`);
  return value;
}

export function readInt(value, path, { min = -MAX_CENTS, max = MAX_CENTS } = {}) {
  if (typeof value !== 'number' || !Number.isSafeInteger(value)) fail(path, 'verwacht een geheel getal');
  if (value < min || value > max) fail(path, `waarde buiten het toegestane bereik (${min} tot ${max})`);
  return value;
}

/** Millisecond timestamp (createdAt, lastBackup). A missing or null value becomes 0. */
export function readTimestamp(value, path) {
  if (value === undefined || value === null) return 0;
  return readInt(value, path, { min: 0, max: MAX_TIMESTAMP });
}

export function readBool(value, path) {
  if (typeof value !== 'boolean') fail(path, 'verwacht ja of nee');
  return value;
}

export function readEnum(value, path, allowed) {
  if (!allowed.includes(value)) fail(path, `onbekende waarde (toegestaan: ${allowed.join(', ')})`);
  return value;
}

/** ISO date. With `optional`, a missing value becomes an empty string. */
export function readDate(value, path, { optional = false } = {}) {
  if (optional && (value === undefined || value === null || value === '')) return '';
  if (typeof value !== 'string' || !isValidIso(value)) fail(path, 'verwacht een geldige datum (JJJJ-MM-DD)');
  return value;
}

export function readId(value, path, { optional = false } = {}) {
  if (optional && (value === undefined || value === null || value === '')) return '';
  if (typeof value !== 'string' || !ID_PATTERN.test(value)) fail(path, 'ongeldig id');
  return value;
}

/** Small flat map of module extras: short keys, text or whole numbers only. */
export function readExtras(value, path) {
  if (value === undefined || value === null) return {};
  const source = readObject(value, path);
  const keys = Object.keys(source);
  if (keys.length > 8) fail(path, 'te veel velden');
  const out = {};
  for (const key of keys) {
    if (!/^[a-z][A-Za-z0-9]{0,19}$/.test(key)) fail(`${path}.${key}`, 'ongeldige veldnaam');
    const item = source[key];
    out[key] = typeof item === 'string' ? readString(item, `${path}.${key}`, 60) : readInt(item, `${path}.${key}`);
  }
  return out;
}

/** The set of readers handed to module validators, so modules do not import this file's internals. */
export const readers = {
  object: readObject,
  array: readArray,
  string: readString,
  int: readInt,
  timestamp: readTimestamp,
  bool: readBool,
  oneOf: readEnum,
  date: readDate,
  id: readId,
  extras: readExtras,
};
