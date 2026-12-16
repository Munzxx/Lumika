// Settings: saving each section of the settings page, and the buttons that help to fill in the standard texts.
// Every section is its own form with a hidden `section` field, so saving one section never touches another.

import { TEXT_LIMITS } from '../constants.js';
import { yearOf } from '../core/dates.js';
import { NUMBER_DIGITS, DEFAULT_NUMBER_FORMAT, formatProblem } from '../domain/numbering.js';
import { DEFAULT_MAIL_BODY, DEFAULT_MAIL_SUBJECT, DEFAULT_PAY_TEXT, INVOICE_FIELDS, MAIL_FIELDS, unknownFields } from '../domain/templates.js';
import { allModules } from '../modules/registry.js';

/** The built-in text of each standard-text field: a field left at this text is stored as empty, which means "built-in". */
export const TEXT_DEFAULTS = { payText: DEFAULT_PAY_TEXT, mailSubject: DEFAULT_MAIL_SUBJECT, mailBody: DEFAULT_MAIL_BODY };
const FIELDS_OF = { payText: INVOICE_FIELDS, mailSubject: MAIL_FIELDS, mailBody: MAIL_FIELDS };
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const fieldList = (fields) => fields.map(([name]) => `{${name}}`).join(', ');

/** Text from a form: line breaks as \n. */
const text = (form, name) => form.get(name).replace(/\r\n?/g, '\n');

/** A standard text: empty or equal to the built-in text means "use the built-in", anything else must use known fields only. */
function readStandardText(form, name, label) {
  const value = text(form, name);
  if (value === '' || value === TEXT_DEFAULTS[name]) return { value: '' };
  const unknown = unknownFields(value, FIELDS_OF[name]);
  if (unknown.length) return { error: `${label}: het invulveld {${unknown[0]}} bestaat niet. Je kunt kiezen uit ${fieldList(FIELDS_OF[name])}.` };
  return { value };
}

const SECTION_SAVERS = {
  bedrijf(form, company) {
    const email = form.get('email');
    if (email !== '' && !EMAIL.test(email)) return { error: 'Controleer het e-mailadres van je bedrijf.' };
    const iban = form.get('iban').replace(/\s+/g, '').toUpperCase();
    if (iban !== '' && !/^[A-Z]{2}\d{2}[A-Z0-9]{8,30}$/.test(iban)) return { error: 'Controleer je IBAN. Een Nederlands IBAN begint met NL en heeft 18 tekens.' };
    Object.assign(company, { name: form.get('name'), kvk: form.get('kvk'), btw: form.get('btw'), street: form.get('street'), city: form.get('city'), email, phone: form.get('phone'), iban });
    return {};
  },

  nummering(form, company, ctx) {
    const payDays = Number(form.get('payDays'));
    if (!Number.isInteger(payDays) || payDays < 0 || payDays > 365) return { error: 'De betaaltermijn is een heel aantal dagen tussen 0 en 365.' };
    const digits = Number(form.get('numberDigits'));
    if (!Number.isInteger(digits) || digits < NUMBER_DIGITS.min || digits > NUMBER_DIGITS.max) return { error: `Het aantal cijfers is een heel getal tussen ${NUMBER_DIGITS.min} en ${NUMBER_DIGITS.max}.` };
    const format = form.get('numberFormat') || DEFAULT_NUMBER_FORMAT;
    const problem = formatProblem(format, digits);
    if (problem) return { error: problem };
    const startText = form.get('numberStart');
    const start = startText === '' ? 1 : Number(startText);
    if (!Number.isInteger(start) || start < 1 || start > 999_999) return { error: 'Het eerstvolgende nummer is een heel getal van 1 of hoger, of laat het leeg.' };
    Object.assign(company, { payDays, autoNumber: form.has('autoNumber'), numberFormat: format, numberDigits: digits, numberStart: start, numberStartYear: start > 1 ? yearOf(ctx.today) : 0 });
    return {};
  },

  teksten(form, company) {
    const pay = readStandardText(form, 'payText', 'De betaaltekst');
    if (pay.error) return pay;
    Object.assign(company, { payText: pay.value, invoiceNote: form.get('invoiceNote'), korText: text(form, 'korText'), zeroText: text(form, 'zeroText') });
    return {};
  },

  mail(form, company) {
    const subject = readStandardText(form, 'mailSubject', 'Het onderwerp');
    if (subject.error) return subject;
    const body = readStandardText(form, 'mailBody', 'De mailtekst');
    if (body.error) return body;
    Object.assign(company, { mailSubject: subject.value, mailBody: body.value });
    return {};
  },

  boekhouding(form, company) {
    const reservePct = Number(form.get('reservePct'));
    if (!Number.isInteger(reservePct) || reservePct < 0 || reservePct > 100) return { error: 'Het percentage om opzij te zetten is een heel getal tussen 0 en 100.' };
    Object.assign(company, { reservePct, kor: form.has('kor'), modules: Object.fromEntries(allModules().map((m) => [m.id, form.has(`mod_${m.id}`)])) });
    return {};
  },
};

export function submitSettings(form, ctx) {
  const save = SECTION_SAVERS[form.get('section')];
  if (!save) return { error: 'Deze instellingen kunnen niet worden opgeslagen.' };
  const company = { ...ctx.data.company };
  const result = save(form, company, ctx);
  if (result.error) return result;
  Object.assign(ctx.data.company, company);
  return { message: 'Instellingen opgeslagen' };
}

// --- buttons next to the standard texts -------------------------------------------------------------

let lastField = null;

/** Remembers which text field the person was in, so a click on a fill-in field goes there. */
export function rememberTemplateField(target) {
  lastField = target;
}

export const SETTINGS_ACTIONS = {
  'tpl-insert': (name, button) => {
    const form = button.closest('form');
    const field = lastField && form?.contains(lastField) ? lastField : form?.querySelector('[data-tpl]');
    if (!field) return;
    const tag = `{${name}}`;
    const at = field.selectionStart ?? field.value.length;
    const room = TEXT_LIMITS[field.name] ?? 300;
    if (field.value.length - (field.selectionEnd - at) + tag.length > room) return;
    field.setRangeText(tag, at, field.selectionEnd ?? at, 'end');
    field.focus();
    field.dispatchEvent(new Event('input', { bubbles: true }));
  },
  'tpl-default': (name, button) => {
    const field = button.closest('form')?.elements[name];
    if (!field || !(name in TEXT_DEFAULTS)) return;
    field.value = TEXT_DEFAULTS[name];
    field.focus();
  },
};
