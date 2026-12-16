// Standard texts with fill-in fields, for the text under an invoice and for the mail that goes with it.
// A field is written between braces, for example {nummer}. Pure functions: the same text and values always give the same result.

/** The fields that can be used in the text of an invoice and in the mail, with what each one is. */
export const INVOICE_FIELDS = [
  ['nummer', 'Factuurnummer'],
  ['kenmerk', 'Kenmerk van de factuur'],
  ['klant', 'Naam van de klant'],
  ['bedrijf', 'Jouw bedrijfsnaam'],
  ['bedrag', 'Totaalbedrag incl. btw'],
  ['factuurdatum', 'Factuurdatum'],
  ['vervaldatum', 'Vervaldatum'],
  ['iban', 'Jouw IBAN'],
  ['betalingskenmerk', 'Betalingskenmerk (RF…)'],
];

/** Only in the mail: the payment text of the invoice itself. */
export const MAIL_FIELDS = [...INVOICE_FIELDS, ['betaaltekst', 'De betaaltekst van de factuur']];

const FIELD = /\{([^{}]*)\}/g;

/** The names between braces in a text that are not in `allowed` (a list of [name, label]). */
export function unknownFields(text, allowed) {
  const known = new Set(allowed.map(([name]) => name));
  const unknown = [];
  for (const [, name] of String(text).matchAll(FIELD)) if (!known.has(name) && !unknown.includes(name)) unknown.push(name);
  return unknown;
}

/** Replaces every {field} by its value. A field without a value is replaced by nothing; a text without fields is unchanged. */
export function fillTemplate(text, values) {
  return String(text).replace(FIELD, (match, name) => (Object.hasOwn(values, name) ? String(values[name] ?? '') : match));
}

/** The built-in texts, written with fields. An empty text in the settings means: use these (see paymentText and defaultMail). */
export const DEFAULT_PAY_TEXT = 'Wij verzoeken u vriendelijk het bovenstaande bedrag van {bedrag} vóór {vervaldatum} te voldoen op onze bankrekening {iban} onder vermelding van {betalingskenmerk}. Voor vragen kunt u contact opnemen per e-mail.';
export const DEFAULT_MAIL_SUBJECT = 'Factuur {nummer} van {bedrijf}';
export const DEFAULT_MAIL_BODY = 'Beste {klant},\n\nHierbij ontvangt u factuur {nummer} van {factuurdatum} voor een bedrag van {bedrag}. De factuur zit als PDF in de bijlage.\n\n{betaaltekst}\n\nMet vriendelijke groet,\n{bedrijf}';
