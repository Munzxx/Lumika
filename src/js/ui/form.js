import { MAX_TEXT, TEXT_LIMITS } from '../constants.js';

/**
 * Longest accepted text per form field. These match the limits of the data schema, so whatever
 * a person can type is always something the app can store and read back. Other fields: 300.
 */
export const FIELD_LIMITS = {
  name: MAX_TEXT.name,
  party: MAX_TEXT.party,
  tenant: MAX_TEXT.party,
  from: MAX_TEXT.name,
  to: MAX_TEXT.name,
  plate: 20,
  kvk: 40,
  btw: 40,
  email: 120,
  number: MAX_TEXT.number,
  desc: MAX_TEXT.description,
  note: MAX_TEXT.note,
  ref: MAX_TEXT.ref,
  phone: 40,
  match: MAX_TEXT.short,
  street: 120,
  city: 80,
  iban: 40,
  invoiceNote: MAX_TEXT.note,
  ...TEXT_LIMITS,
  numberStart: 9,
  numberDigits: 2,
  payDays: 3,
  address: 120,
  buyerAddress: 120,
  buyerCity: 80,
  buyerEmail: 120,
  buyerBtw: 40,
  line_desc: MAX_TEXT.description,
  line_qty: 12,
  line_unit: 20,
};
const DEFAULT_LIMIT = 300;

export const limitFor = (name) => FIELD_LIMITS[name] ?? DEFAULT_LIMIT;

/** Trimmed access to the values of a submitted form. Text is cut at the field's limit. */
export function readForm(formElement) {
  const data = new FormData(formElement);
  return {
    get: (name) => String(data.get(name) ?? '').trim().slice(0, limitFor(name)),
    has: (name) => data.get(name) !== null,
    /** All values of a field that occurs more than once, such as the lines of an invoice. */
    all: (name) => data.getAll(name).map((value) => String(value).trim().slice(0, limitFor(name))),
  };
}
