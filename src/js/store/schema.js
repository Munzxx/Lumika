// The shape of stored data (schema version 10), the migrations from versions 1 to 9, and validation.
// Anything that comes from storage or from a backup file passes through parseData() before use.

import {
  BANK_LINE_STATUSES,
  BASE_CATEGORIES,
  CONTACT_TYPES,
  IMPORT_RULE_ACTIONS,
  INVOICE_LIMITS,
  LOGO_LIMITS,
  MAX_TEXT,
  PRIVATE_DIRECTIONS,
  RECURRING_STEPS,
  SCHEMA_VERSION,
  TEXT_LIMITS,
  VAT_RATES,
} from '../constants.js';
import { DEFAULT_NUMBER_FORMAT, NUMBER_DIGITS, formatProblem } from '../domain/numbering.js';
import { allModules } from '../modules/registry.js';
import { DataError, isPlainObject, readers } from './readers.js';

const { object, array, string, int, bool, oneOf, date, id, extras, timestamp } = readers;

export function defaultData() {
  const modules = {};
  const moduleData = {};
  for (const mod of allModules()) {
    modules[mod.id] = false;
    moduleData[mod.id] = mod.defaultData ? mod.defaultData() : {};
  }
  return {
    schemaVersion: SCHEMA_VERSION,
    setup: false,
    demo: false,
    company: {
      name: '',
      kvk: '',
      btw: '',
      street: '',
      city: '',
      email: '',
      iban: '',
      invoiceNote: '',
      payText: '',
      mailSubject: '',
      mailBody: '',
      korText: '',
      zeroText: '',
      numberFormat: DEFAULT_NUMBER_FORMAT,
      numberDigits: NUMBER_DIGITS.default,
      numberStart: 1,
      numberStartYear: 0,
      phone: '',
      logo: '',
      kor: false,
      payDays: 14,
      autoNumber: true,
      reservePct: 0,
      lastBackup: 0,
      modules,
    },
    contacts: [],
    entries: [],
    recurring: [],
    bankLines: [],
    importRules: [],
    receipts: [],
    vatPayments: [],
    opening: defaultOpening(),
    deleted: [],
    moduleData,
  };
}

/**
 * The opening balance: what the business owned and owed on `date`, as far as it cannot be worked out from the
 * bookings. Everything before that date is taken as already in these figures. All amounts are cents.
 * `vat` is signed: positive = still to pay to the tax office, negative = still to receive.
 */
export function defaultOpening() {
  return { date: '', bank: 0, fixedAssets: 0, otherReceivables: 0, vat: 0, debts: 0 };
}

// ---------------------------------------------------------------------------------------------
// Migration

const toCents = (euros) => Math.round(Number(euros) * 100);
const toHundredths = (value) => Math.round(Number(value) * 100);
/** Version 1 treated an empty or zero business share as 100%. Fractions are rounded into 1..100. */
const toPercent = (value) => {
  const raw = Number(value);
  if (!Number.isFinite(raw) || raw === 0) return 100;
  return Math.min(100, Math.max(1, Math.round(raw)));
};

/** Version 1 kept money as floating point euros and hours, trips, rentals and vehicles in other places. */
function migrateV1(old) {
  const entries = [];
  const hours = [];
  const trips = [];
  for (const item of Array.isArray(old.entries) ? old.entries : []) {
    if (!isPlainObject(item)) continue;
    if (item.type === 'inc') {
      entries.push({ ...item, amount: toCents(item.amount), x: migrateExtras(item.x) });
    } else if (item.type === 'exp') {
      entries.push({ ...item, amount: toCents(item.amount), bizPct: toPercent(item.bizPct), x: migrateExtras(item.x) });
    } else if (item.type === 'hrs') {
      hours.push({ id: item.id, date: item.date, hours100: toHundredths(item.hours), act: item.act, note: item.note, createdAt: item.createdAt });
    } else if (item.type === 'trip') {
      trips.push({
        id: item.id,
        date: item.date,
        vehicle: item.vehicle,
        from: item.from,
        to: item.to,
        km100: toHundredths(item.km),
        party: item.party,
        note: item.note,
        createdAt: item.createdAt,
      });
    } else {
      throw new DataError(`entries: onbekend soort boeking "${String(item.type)}"`);
    }
  }
  const recurring = (Array.isArray(old.recurring) ? old.recurring : []).map((r) => ({
    ...r,
    amount: toCents(r.amount),
    bizPct: toPercent(r.bizPct),
    x: migrateExtras(r.x),
  }));
  const rentals = (Array.isArray(old.rentals) ? old.rentals : []).map((rt) => ({
    ...rt,
    rent: toCents(rt.rent),
    deposit: toCents(rt.deposit || 0),
  }));
  const company = isPlainObject(old.company) ? { ...old.company } : {};
  if (company.reservePct !== undefined) company.reservePct = Math.round(Number(company.reservePct) || 0);
  if (typeof company.payDays === 'string' && company.payDays.trim() !== '' && Number.isFinite(Number(company.payDays))) company.payDays = Number(company.payDays);
  const contacts = Array.isArray(old.contacts)
    ? old.contacts.map((c) => (isPlainObject(c) && !CONTACT_TYPES.includes(c.type) ? { ...c, type: 'klant' } : c))
    : old.contacts;
  return {
    schemaVersion: SCHEMA_VERSION,
    setup: old.setup,
    demo: old.demo,
    company,
    contacts,
    entries,
    recurring,
    moduleData: {
      uren: { hours },
      verhuur: { rentals },
      transport: { vehicles: old.vehicles, trips },
    },
  };
}

function migrateExtras(x) {
  if (!isPlainObject(x)) return {};
  const out = { ...x };
  if (out.fee !== undefined) out.fee = toCents(out.fee);
  return out;
}

/** Version 2 had no private bookings, bank lines or import rules; everything else is unchanged. */
function migrateV2(old) {
  return { ...old, schemaVersion: 3, bankLines: [], importRules: [] };
}

/** Version 3 had no receipts (photos of receipts and invoices); everything else is unchanged. */
function migrateV3(old) {
  return { ...old, schemaVersion: 4, receipts: [] };
}

/**
 * Version 4 bank lines had the statuses matched, booked, prive and neutral and no link to a booking.
 * Version 5 has open, linked, other and private, with the ids of the bookings they are linked to.
 * A booked or private line stays so only when its booking (found through the `src` key) still exists.
 */
function migrateV4(old) {
  const bySource = new Map();
  for (const entry of Array.isArray(old.entries) ? old.entries : []) {
    if (isPlainObject(entry) && typeof entry.src === 'string' && entry.src) bySource.set(entry.src, entry);
  }
  const bankLines = (Array.isArray(old.bankLines) ? old.bankLines : []).map((line) => {
    if (!isPlainObject(line)) return line;
    const { status, ...rest } = line;
    const base = { ...rest, name: '', entryIds: [] };
    if (status === 'booked') {
      const entry = bySource.get(`${line.key}:exp`);
      return entry ? { ...base, status: 'linked', entryIds: [entry.id] } : { ...base, status: 'open' };
    }
    if (status === 'prive') {
      const entry = bySource.get(`${line.key}:prv`);
      return entry ? { ...base, status: 'private', entryIds: [entry.id] } : { ...base, status: 'open' };
    }
    return { ...base, status: status === 'matched' || status === 'neutral' ? 'other' : status };
  });
  return { ...old, schemaVersion: 5, bankLines };
}

/**
 * Version 6 adds `updatedAt` (when a record last changed) and `deleted` (ids of removed records with the time of
 * removal). Both are kept up to date by store/changes.js and are what lets changes from two devices be merged.
 * Existing records get no `updatedAt`; a missing value counts as "older than any change".
 */
function migrateV5(old) {
  return { ...old, schemaVersion: 6, deleted: [] };
}

/**
 * Version 7 adds the opening balance (`opening`) and the payments of btw to the tax office (`vatPayments`), which
 * the balance sheet needs. A person fills them in when they want a balance sheet; empty is a valid state.
 */
function migrateV6(old) {
  return { ...old, schemaVersion: 7, opening: defaultOpening(), vatPayments: [] };
}

/**
 * Version 8 adds invoices: a sale can carry an `invoice` (lines, the customer's address as it was on the invoice),
 * the business has an address, e-mail and IBAN for the invoice, and a contact has an address. All of them are
 * optional, so nothing in older data changes. The version is raised so that an older Lumika refuses these data
 * instead of silently dropping the invoice lines when it saves.
 */
function migrateV7(old) {
  return { ...old, schemaVersion: 8 };
}

/**
 * Version 9 adds to the invoice a reference of its own (`invoice.ref`), a date per line (`lines[].date`), and to the
 * business a telephone number and a logo (a JPEG as data URL). All optional; the version is raised for the same reason
 * as in version 8: an older Lumika must refuse these data instead of dropping the new fields when it saves.
 */
function migrateV8(old) {
  return { ...old, schemaVersion: 9 };
}

/**
 * Version 9 to 10: the company can have standard texts (`payText`, `mailSubject`, `mailBody`, `korText`, `zeroText`) and
 * settings for the invoice numbers (`numberFormat`, `numberDigits`, `numberStart`, `numberStartYear`). All are optional
 * with the old behaviour as default, so only the version changes (an older Lumika then refuses these data).
 */
function migrateV9(old) {
  return { ...old, schemaVersion: 10 };
}

/** Each step brings data of one version up to the next. */
const MIGRATION_STEPS = { 2: migrateV2, 3: migrateV3, 4: migrateV4, 5: migrateV5, 6: migrateV6, 7: migrateV7, 8: migrateV8, 9: migrateV9 };

/** Brings stored data of any supported version up to the current schema, or throws. */
export function migrate(raw) {
  if (!isPlainObject(raw)) throw new DataError('De gegevens hebben een onbekende vorm');
  if (raw.schemaVersion === SCHEMA_VERSION) return raw;
  if (MIGRATION_STEPS[raw.schemaVersion]) {
    let data = raw;
    while (data.schemaVersion !== SCHEMA_VERSION) data = MIGRATION_STEPS[data.schemaVersion](data);
    return data;
  }
  if (typeof raw.schemaVersion === 'number' && raw.schemaVersion > SCHEMA_VERSION) {
    throw new DataError('Deze gegevens komen uit een nieuwere versie van Lumika. Open de nieuwste versie van de app.');
  }
  if (raw.v === 1) return migrateV1(raw);
  throw new DataError('De gegevens hebben een onbekende versie');
}

// ---------------------------------------------------------------------------------------------
// Validation

function readCompany(raw, path) {
  const c = object(raw ?? {}, path);
  const modulesRaw = object(c.modules ?? {}, `${path}.modules`);
  const modules = {};
  for (const mod of allModules()) modules[mod.id] = modulesRaw[mod.id] === undefined ? false : bool(modulesRaw[mod.id], `${path}.modules.${mod.id}`);
  return {
    name: string(c.name, `${path}.name`, MAX_TEXT.name),
    kvk: string(c.kvk, `${path}.kvk`, 40),
    btw: string(c.btw, `${path}.btw`, 40),
    street: string(c.street, `${path}.street`, 120),
    city: string(c.city, `${path}.city`, 80),
    email: string(c.email, `${path}.email`, 120),
    iban: string(c.iban, `${path}.iban`, 40),
    invoiceNote: string(c.invoiceNote, `${path}.invoiceNote`, MAX_TEXT.note),
    payText: string(c.payText, `${path}.payText`, TEXT_LIMITS.payText),
    mailSubject: string(c.mailSubject, `${path}.mailSubject`, TEXT_LIMITS.mailSubject),
    mailBody: string(c.mailBody, `${path}.mailBody`, TEXT_LIMITS.mailBody),
    korText: string(c.korText, `${path}.korText`, TEXT_LIMITS.korText),
    zeroText: string(c.zeroText, `${path}.zeroText`, TEXT_LIMITS.zeroText),
    numberFormat: readNumberFormat(c.numberFormat, c.numberDigits, `${path}.numberFormat`),
    numberDigits: c.numberDigits === undefined ? NUMBER_DIGITS.default : int(c.numberDigits, `${path}.numberDigits`, { min: NUMBER_DIGITS.min, max: NUMBER_DIGITS.max }),
    numberStart: c.numberStart === undefined ? 1 : int(c.numberStart, `${path}.numberStart`, { min: 1, max: 999_999_999 }),
    numberStartYear: c.numberStartYear === undefined ? 0 : int(c.numberStartYear, `${path}.numberStartYear`, { min: 0, max: 9999 }),
    phone: string(c.phone, `${path}.phone`, 40),
    logo: readLogo(c.logo, `${path}.logo`),
    kor: c.kor === undefined ? false : bool(c.kor, `${path}.kor`),
    payDays: c.payDays === undefined ? 14 : int(c.payDays, `${path}.payDays`, { min: 0, max: 365 }),
    autoNumber: c.autoNumber === undefined ? true : bool(c.autoNumber, `${path}.autoNumber`),
    reservePct: c.reservePct === undefined ? 0 : int(c.reservePct, `${path}.reservePct`, { min: 0, max: 100 }),
    lastBackup: timestamp(c.lastBackup, `${path}.lastBackup`),
    modules,
  };
}

/** The format of the invoice numbers; empty or missing means the standard one. */
function readNumberFormat(value, digits, path) {
  if (value === undefined || value === '') return DEFAULT_NUMBER_FORMAT;
  const text = string(value, path, TEXT_LIMITS.numberFormat);
  const problem = formatProblem(text, digits === undefined ? NUMBER_DIGITS.default : Number(digits));
  if (problem) throw new DataError(`${path}: ${problem}`);
  return text;
}

/** The logo is a JPEG as a base64 data URL; anything else (or something too large) is refused. */
function readLogo(value, path) {
  const text = string(value, path, LOGO_LIMITS.maxChars);
  if (text !== '' && !/^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(text)) throw new DataError(`${path}: het logo moet een JPEG-afbeelding zijn`);
  return text;
}

function readContact(raw, path) {
  const c = object(raw, path);
  const name = string(c.name, `${path}.name`, MAX_TEXT.name);
  if (name === '') throw new DataError(`${path}.name: naam ontbreekt`);
  return {
    id: id(c.id, `${path}.id`),
    name,
    type: oneOf(c.type, `${path}.type`, CONTACT_TYPES),
    kvk: string(c.kvk, `${path}.kvk`, 40),
    btw: string(c.btw, `${path}.btw`, 40),
    email: string(c.email, `${path}.email`, 120),
    address: string(c.address, `${path}.address`, 120),
    city: string(c.city, `${path}.city`, 80),
    note: string(c.note, `${path}.note`, MAX_TEXT.note),
  };
}

function readEntry(raw, path) {
  const e = object(raw, path);
  const type = oneOf(e.type, `${path}.type`, ['inc', 'exp', 'prv']);
  const clean = {
    id: id(e.id, `${path}.id`),
    type,
    date: date(e.date, `${path}.date`),
    party: string(e.party, `${path}.party`, MAX_TEXT.party),
    desc: string(e.desc, `${path}.desc`, MAX_TEXT.description),
    amount: int(e.amount, `${path}.amount`, type === 'prv' ? { min: 1 } : undefined),
    createdAt: timestamp(e.createdAt, `${path}.createdAt`),
    x: extras(e.x, `${path}.x`),
  };
  // Key of the import line this booking came from. Importing the same line again is skipped.
  const src = string(e.src, `${path}.src`, MAX_TEXT.source);
  if (src) clean.src = src;

  if (type === 'prv') {
    clean.dir = oneOf(e.dir, `${path}.dir`, PRIVATE_DIRECTIONS);
    clean.natura = e.natura === undefined ? false : bool(e.natura, `${path}.natura`);
    return clean;
  }

  clean.vatRate = oneOf(e.vatRate, `${path}.vatRate`, VAT_RATES);
  const recurringId = id(e.recurringId, `${path}.recurringId`, { optional: true });
  if (recurringId) clean.recurringId = recurringId;
  if (type === 'inc') {
    clean.number = string(e.number, `${path}.number`, MAX_TEXT.number);
    clean.status = e.status === undefined ? 'open' : oneOf(e.status, `${path}.status`, ['open', 'paid']);
    clean.paidDate = date(e.paidDate, `${path}.paidDate`, { optional: true });
    clean.due = date(e.due, `${path}.due`, { optional: true });
    const ref = string(e.ref, `${path}.ref`, MAX_TEXT.ref);
    if (ref) clean.ref = ref;
    if (e.invoice !== undefined) clean.invoice = readInvoice(e.invoice, `${path}.invoice`);
  } else {
    clean.cat = string(e.cat, `${path}.cat`, MAX_TEXT.category) || 'Overig';
    clean.bizPct = e.bizPct === undefined ? 100 : int(e.bizPct, `${path}.bizPct`, { min: 1, max: 100 });
    clean.receipt = e.receipt === undefined ? false : bool(e.receipt, `${path}.receipt`);
    // Paid on the date of the expense unless stated otherwise: stored only when it differs, so older data is unchanged.
    if (e.status !== undefined && oneOf(e.status, `${path}.status`, ['open', 'paid']) === 'open') clean.status = 'open';
    const paidDate = date(e.paidDate, `${path}.paidDate`, { optional: true });
    if (paidDate && clean.status !== 'open') clean.paidDate = paidDate;
    if (e.auto !== undefined) clean.auto = bool(e.auto, `${path}.auto`);
    if (e.foreign !== undefined) clean.foreign = bool(e.foreign, `${path}.foreign`);
  }
  return clean;
}

/** The optional date of one invoice line, as `{ date }` so a line without one stays without the key. */
function lineDate(value, path) {
  const day = date(value, path, { optional: true });
  return day ? { date: day } : {};
}

/** What makes a sale an invoice: the lines, the delivery date, the customer as printed, and when it was e-mailed. */
function readInvoice(raw, path) {
  const inv = object(raw, path);
  const lines = array(inv.lines, `${path}.lines`, INVOICE_LIMITS.lines).map((value, i) => {
    const line = object(value, `${path}.lines[${i}]`);
    return {
      desc: string(line.desc, `${path}.lines[${i}].desc`, MAX_TEXT.description),
      qty100: int(line.qty100, `${path}.lines[${i}].qty100`, { min: 1, max: INVOICE_LIMITS.qty100 }),
      unit: int(line.unit, `${path}.lines[${i}].unit`),
      ...lineDate(line.date, `${path}.lines[${i}].date`),
    };
  });
  if (lines.length === 0) throw new DataError(`${path}.lines: een factuur heeft minstens één regel`);
  const buyer = object(inv.buyer ?? {}, `${path}.buyer`);
  const clean = {
    delivery: date(inv.delivery, `${path}.delivery`, { optional: true }),
    buyer: {
      address: string(buyer.address, `${path}.buyer.address`, 120),
      city: string(buyer.city, `${path}.buyer.city`, 80),
      email: string(buyer.email, `${path}.buyer.email`, 120),
      btw: string(buyer.btw, `${path}.buyer.btw`, 40),
    },
    lines,
  };
  const note = string(inv.note, `${path}.note`, MAX_TEXT.note);
  if (note) clean.note = note;
  const ref = string(inv.ref, `${path}.ref`, MAX_TEXT.ref);
  if (ref) clean.ref = ref;
  const sentAt = timestamp(inv.sentAt, `${path}.sentAt`);
  if (sentAt) clean.sentAt = sentAt;
  return clean;
}

function readBankLine(raw, path) {
  const l = object(raw, path);
  const key = string(l.key, `${path}.key`, MAX_TEXT.source);
  if (key === '') throw new DataError(`${path}.key: sleutel ontbreekt`);
  const entryIds = array(l.entryIds, `${path}.entryIds`, 200).map((value, i) => id(value, `${path}.entryIds[${i}]`));
  return {
    id: id(l.id, `${path}.id`),
    key,
    date: date(l.date, `${path}.date`),
    amount: int(l.amount, `${path}.amount`),
    name: string(l.name, `${path}.name`, MAX_TEXT.name),
    desc: string(l.desc, `${path}.desc`, MAX_TEXT.source),
    status: oneOf(l.status, `${path}.status`, BANK_LINE_STATUSES),
    note: string(l.note, `${path}.note`, MAX_TEXT.source),
    entryIds,
  };
}

/**
 * A linked line points at one expense (money out) or at sales (money in); a private line at its one private
 * booking; an open line or one marked "overig" at nothing. A booking belongs to one line at most.
 */
function checkBankLinks(data) {
  const typeOf = new Map(data.entries.map((e) => [e.id, e.type]));
  const used = new Set();
  data.bankLines.forEach((line, i) => {
    const at = `bankLines[${i}]`;
    const types = line.entryIds.map((entryId) => typeOf.get(entryId));
    if (types.includes(undefined)) throw new DataError(`${at}.entryIds: de boeking bij deze bankregel bestaat niet`);
    for (const entryId of line.entryIds) {
      if (used.has(entryId)) throw new DataError(`${at}.entryIds: een boeking is aan meer dan één bankregel gekoppeld`);
      used.add(entryId);
    }
    if (line.status === 'linked') {
      if (line.entryIds.length === 0) throw new DataError(`${at}: een gekoppelde bankregel heeft een boeking nodig`);
      if (line.amount < 0 && !(line.entryIds.length === 1 && types[0] === 'exp')) throw new DataError(`${at}: een betaling is aan precies één uitgave gekoppeld`);
      if (line.amount >= 0 && !types.every((type) => type === 'inc')) throw new DataError(`${at}: een bijschrijving is alleen aan verkopen gekoppeld`);
    } else if (line.status === 'private') {
      if (!(line.entryIds.length === 1 && types[0] === 'prv')) throw new DataError(`${at}: een privé-regel heeft precies één privé-boeking nodig`);
    } else if (line.entryIds.length > 0) {
      throw new DataError(`${at}: deze bankregel mag geen boekingen hebben`);
    }
  });
}

function readOpening(raw, path) {
  const o = object(raw ?? {}, path);
  const money = (key, options) => (o[key] === undefined ? 0 : int(o[key], `${path}.${key}`, options));
  return {
    date: date(o.date, `${path}.date`, { optional: true }),
    bank: money('bank'),
    fixedAssets: money('fixedAssets', { min: 0 }),
    otherReceivables: money('otherReceivables', { min: 0 }),
    vat: money('vat'),
    debts: money('debts', { min: 0 }),
  };
}

function readVatPayment(raw, path) {
  const p = object(raw, path);
  const amount = int(p.amount, `${path}.amount`);
  if (amount === 0) throw new DataError(`${path}.amount: bedrag ontbreekt`);
  const payment = {
    id: id(p.id, `${path}.id`),
    date: date(p.date, `${path}.date`),
    amount,
    note: string(p.note, `${path}.note`, MAX_TEXT.note),
  };
  // set when the payment was made from a bank line (the line is then "other" with a btw note)
  const lineId = id(p.lineId, `${path}.lineId`, { optional: true });
  if (lineId) payment.lineId = lineId;
  return payment;
}

function readImportRule(raw, path) {
  const r = object(raw, path);
  const match = string(r.match, `${path}.match`, MAX_TEXT.short);
  if (match === '') throw new DataError(`${path}.match: tekst ontbreekt`);
  return {
    id: id(r.id, `${path}.id`),
    match,
    action: oneOf(r.action, `${path}.action`, IMPORT_RULE_ACTIONS),
    cat: string(r.cat, `${path}.cat`, MAX_TEXT.category) || 'Overig',
    party: string(r.party, `${path}.party`, MAX_TEXT.party),
  };
}

function readReceipt(raw, path) {
  const r = object(raw, path);
  const clean = {
    id: id(r.id, `${path}.id`),
    createdAt: timestamp(r.createdAt, `${path}.createdAt`),
    name: string(r.name, `${path}.name`, MAX_TEXT.name),
    party: string(r.party, `${path}.party`, MAX_TEXT.party),
    note: string(r.note, `${path}.note`, MAX_TEXT.note),
    size: r.size === undefined ? 0 : int(r.size, `${path}.size`, { min: 0 }),
  };
  const day = date(r.date, `${path}.date`, { optional: true });
  if (day) clean.date = day;
  if (r.amount !== undefined) clean.amount = int(r.amount, `${path}.amount`, { min: 1 });
  const entryId = id(r.entryId, `${path}.entryId`, { optional: true });
  if (entryId) clean.entryId = entryId;
  return clean;
}

function readRecurring(raw, path) {
  const r = object(raw, path);
  const kind = oneOf(r.kind, `${path}.kind`, ['inc', 'exp']);
  const clean = {
    id: id(r.id, `${path}.id`),
    kind,
    party: string(r.party, `${path}.party`, MAX_TEXT.party),
    desc: string(r.desc, `${path}.desc`, MAX_TEXT.description),
    amount: int(r.amount, `${path}.amount`),
    vatRate: oneOf(r.vatRate, `${path}.vatRate`, VAT_RATES),
    cat: string(r.cat, `${path}.cat`, MAX_TEXT.category) || BASE_CATEGORIES.at(-1),
    bizPct: r.bizPct === undefined ? 100 : int(r.bizPct, `${path}.bizPct`, { min: 1, max: 100 }),
    every: oneOf(r.every, `${path}.every`, Object.keys(RECURRING_STEPS)),
    start: date(r.start, `${path}.start`),
    end: date(r.end, `${path}.end`, { optional: true }),
    x: extras(r.x, `${path}.x`),
    k: r.k === undefined ? 0 : int(r.k, `${path}.k`, { min: 0, max: 5000 }),
    last: date(r.last, `${path}.last`, { optional: true }),
  };
  if (r.module !== undefined && r.module !== '') clean.module = string(r.module, `${path}.module`, 20);
  return clean;
}

/** Adds the optional time of the last change to a record that has already been validated. */
function withStamp(clean, raw, path) {
  if (raw.updatedAt !== undefined) clean.updatedAt = timestamp(raw.updatedAt, `${path}.updatedAt`);
  return clean;
}

const MAX_DELETED = 20_000;

/** Ids of removed records. One entry per id (the latest removal wins). */
function readDeleted(raw) {
  const latest = new Map();
  array(raw, 'deleted', MAX_DELETED).forEach((item, i) => {
    const path = `deleted[${i}]`;
    const o = object(item, path);
    const itemId = id(o.id, `${path}.id`);
    const at = timestamp(o.at, `${path}.at`);
    if (!latest.has(itemId) || latest.get(itemId) < at) latest.set(itemId, at);
  });
  return [...latest].map(([itemId, at]) => ({ id: itemId, at }));
}

function assertUniqueIds(lists) {
  const seen = new Set();
  for (const [name, list] of lists) {
    for (const item of list) {
      if (seen.has(item.id)) throw new DataError(`${name}: id "${item.id}" komt meer dan één keer voor`);
      seen.add(item.id);
    }
  }
}

/** Migrates, validates and cleans data of any supported version. Throws a DataError on the first problem. */
export function parseData(raw) {
  const source = migrate(raw);
  const moduleDataRaw = object(source.moduleData ?? {}, 'moduleData');
  const moduleData = {};
  for (const mod of allModules()) {
    const slice = moduleDataRaw[mod.id] ?? (mod.defaultData ? mod.defaultData() : {});
    moduleData[mod.id] = mod.validateData ? mod.validateData(slice, readers, `moduleData.${mod.id}`) : slice;
  }
  const data = {
    schemaVersion: SCHEMA_VERSION,
    setup: source.setup === undefined ? false : bool(source.setup, 'setup'),
    demo: source.demo === undefined ? false : bool(source.demo, 'demo'),
    company: readCompany(source.company, 'company'),
    contacts: array(source.contacts, 'contacts').map((item, i) => withStamp(readContact(item, `contacts[${i}]`), item, `contacts[${i}]`)),
    entries: array(source.entries, 'entries').map((item, i) => withStamp(readEntry(item, `entries[${i}]`), item, `entries[${i}]`)),
    recurring: array(source.recurring, 'recurring').map((item, i) => withStamp(readRecurring(item, `recurring[${i}]`), item, `recurring[${i}]`)),
    bankLines: array(source.bankLines, 'bankLines').map((item, i) => withStamp(readBankLine(item, `bankLines[${i}]`), item, `bankLines[${i}]`)),
    importRules: array(source.importRules, 'importRules').map((item, i) => withStamp(readImportRule(item, `importRules[${i}]`), item, `importRules[${i}]`)),
    receipts: array(source.receipts, 'receipts').map((item, i) => withStamp(readReceipt(item, `receipts[${i}]`), item, `receipts[${i}]`)),
    vatPayments: array(source.vatPayments ?? [], 'vatPayments').map((item, i) => withStamp(readVatPayment(item, `vatPayments[${i}]`), item, `vatPayments[${i}]`)),
    opening: readOpening(source.opening, 'opening'),
    deleted: readDeleted(source.deleted),
    moduleData,
  };
  const expenseIds = new Set(data.entries.filter((e) => e.type === 'exp').map((e) => e.id));
  data.receipts.forEach((r, i) => {
    if (r.entryId && !expenseIds.has(r.entryId)) throw new DataError(`receipts[${i}].entryId: de uitgave bij deze bon bestaat niet`);
  });
  checkBankLinks(data);
  const moduleLists = allModules().flatMap((mod) => (mod.collections ? mod.collections(data).map((list) => [mod.id, list]) : []));
  assertUniqueIds([['contacts', data.contacts], ['entries', data.entries], ['recurring', data.recurring], ['bankLines', data.bankLines], ['importRules', data.importRules], ['receipts', data.receipts], ['vatPayments', data.vatPayments], ...moduleLists]);
  return data;
}

/** Short numbers for a confirmation message, for example before restoring a backup. */
export function summarize(data) {
  return {
    entries: data.entries.length,
    contacts: data.contacts.length,
    recurring: data.recurring.length,
    bankLines: data.bankLines.length,
    receipts: data.receipts.length,
  };
}
