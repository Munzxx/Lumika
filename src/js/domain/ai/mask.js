// What the assistant is allowed to see of a booking: a short name and description with account numbers,
// e-mail addresses and long digit strings removed. Nothing else about the person or the bank goes into a prompt.

const IBAN = /\b[A-Za-z]{2}\d{2}[ ]?(?:[A-Za-z0-9]{2,4}[ ]?){3,8}\b/g;
const EMAIL = /\S+@\S+\.\S+/g;
const URL_LIKE = /\bhttps?:\/\/\S+/gi;
const LONG_DIGITS = /\d[\d .-]{4,}\d/g;

/** Plain text for a prompt: one line, sensitive-looking parts replaced, cut at `max` characters. */
export function maskText(value, max = 100) {
  return String(value ?? '')
    .replace(EMAIL, '[e-mail]')
    .replace(URL_LIKE, '[link]')
    .replace(IBAN, '[rekening]')
    .replace(LONG_DIGITS, (digits) => (digits.replace(/\D/g, '').length >= 6 ? '…' : digits))
    .replace(/["\\]/g, "'")
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}
