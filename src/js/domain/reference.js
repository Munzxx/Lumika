// The structured payment reference of ISO 11649 ("RF..."). A bank checks the two check digits, and a reference with
// them lets payments be matched to invoices. Lumika makes it from the invoice number, so it needs no storage.

const MAX_BODY = 21;

/** Letters become 10..35, digits stay: the number used for the mod 97 check. */
const toDigits = (text) => [...text].map((char) => (/[A-Z]/.test(char) ? String(char.charCodeAt(0) - 55) : char)).join('');

function mod97(digits) {
  let rest = 0;
  for (const char of digits) rest = (rest * 10 + Number(char)) % 97;
  return rest;
}

/**
 * The reference of an invoice number such as "2026-0026" -> "RF..." (compact, without spaces), or '' when the number
 * has no letters or digits. Longer than 21 characters, only the last 21 are used.
 */
export function paymentReference(number) {
  const body = String(number ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(-MAX_BODY);
  if (body === '') return '';
  const check = String(98 - mod97(toDigits(`${body}RF00`))).padStart(2, '0');
  return `RF${check}${body}`;
}

/** True when the check digits of an "RF..." reference are right (spaces are ignored). */
export function isValidReference(value) {
  const compact = String(value ?? '').replace(/\s+/g, '').toUpperCase();
  if (!/^RF\d{2}[A-Z0-9]{1,21}$/.test(compact)) return false;
  return mod97(toDigits(compact.slice(4) + compact.slice(0, 4))) === 1;
}

/** The reference in groups of four, as it is printed: "RF18 5390 0754 7034". */
export const formatReference = (value) => String(value ?? '').replace(/\s+/g, '').replace(/(.{4})/g, '$1 ').trim();
