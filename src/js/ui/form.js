import { MAX_TEXT } from '../constants.js';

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
  match: MAX_TEXT.short,
};
const DEFAULT_LIMIT = 300;

export const limitFor = (name) => FIELD_LIMITS[name] ?? DEFAULT_LIMIT;

/** Trimmed access to the values of a submitted form. Text is cut at the field's limit. */
export function readForm(formElement) {
  const data = new FormData(formElement);
  return {
    get: (name) => String(data.get(name) ?? '').trim().slice(0, limitFor(name)),
    has: (name) => data.get(name) !== null,
  };
}
