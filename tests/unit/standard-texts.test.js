import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { formatDate } from '../../src/js/core/dates.js';
import { invoiceModel, paymentText, KOR_STATEMENT } from '../../src/js/domain/invoice.js';
import { defaultMail } from '../../src/js/domain/mail.js';
import { DEFAULT_MAIL_BODY, DEFAULT_MAIL_SUBJECT, DEFAULT_PAY_TEXT, INVOICE_FIELDS, MAIL_FIELDS, fillTemplate, unknownFields } from '../../src/js/domain/templates.js';
import { formatProblem, nextInvoiceNumber, nextNumber } from '../../src/js/domain/numbering.js';
import { migrate, parseData } from '../../src/js/store/schema.js';
import { dataWith, sale } from './helpers.js';

const invoiceSale = (overrides = {}) =>
  sale({
    number: '2026-0007', party: 'Klant BV', amount: 100_00, due: '2026-03-24',
    invoice: { delivery: '2026-03-10', buyer: { address: '', city: '', email: 'klant@example.com', btw: '' }, lines: [{ desc: 'Advies', qty100: 100, unit: 100_00 }], ref: 'Order 9' },
    ...overrides,
  });
const nb = (text) => text.replace(/\u00a0/g, ' ');
const company = { name: 'Mijn Bedrijf', iban: 'NL00TEST0000000000', email: 'info@example.com' };
const modelFor = (patch = {}, entry = invoiceSale()) => {
  const data = dataWith({ entries: [entry] });
  Object.assign(data.company, company, patch);
  return invoiceModel(data, entry);
};

describe('fill-in fields', () => {
  test('fillTemplate replaces known fields, empties missing ones and leaves unknown ones as typed', () => {
    assert.equal(fillTemplate('Nr {nummer} voor {klant}', { nummer: '1', klant: 'A' }), 'Nr 1 voor A');
    assert.equal(fillTemplate('Kenmerk: {kenmerk}.', { kenmerk: '' }), 'Kenmerk: .');
    assert.equal(fillTemplate('Hallo {onbekend}', {}), 'Hallo {onbekend}');
    assert.equal(fillTemplate('{{nummer}}', { nummer: '5' }), '{5}');
    assert.equal(fillTemplate('geen velden', { nummer: '1' }), 'geen velden');
  });
  test('values with braces or dollar signs are inserted as they are', () => {
    assert.equal(fillTemplate('{klant}', { klant: '$& {nummer}' }), '$& {nummer}');
  });
  test('unknownFields lists each unknown name once', () => {
    assert.deepEqual(unknownFields('{nummer} {foo} {foo} {bar}', INVOICE_FIELDS), ['foo', 'bar']);
    assert.deepEqual(unknownFields('{betaaltekst}', INVOICE_FIELDS), ['betaaltekst']);
    assert.deepEqual(unknownFields('{betaaltekst}', MAIL_FIELDS), []);
  });
  test('the built-in texts only use fields that exist', () => {
    assert.deepEqual(unknownFields(DEFAULT_PAY_TEXT, INVOICE_FIELDS), []);
    assert.deepEqual(unknownFields(DEFAULT_MAIL_SUBJECT, INVOICE_FIELDS), []);
    assert.deepEqual(unknownFields(DEFAULT_MAIL_BODY, MAIL_FIELDS), []);
  });
});

describe('payment text and mail with standard texts', () => {
  test('without a text of your own the built-in sentence is used, unchanged', () => {
    const text = nb(paymentText(modelFor(), formatDate));
    assert.ok(text.startsWith('Wij verzoeken u vriendelijk het bovenstaande bedrag van € 121,00 vóór 24 mrt 2026 te voldoen op onze bankrekening NL00 TEST 0000 0000 00 onder vermelding van de omschrijving RF'));
  });
  test('the built-in text written with fields gives the same sentence as the built-in logic', () => {
    const plain = paymentText(modelFor(), formatDate);
    const custom = paymentText(modelFor({ payText: DEFAULT_PAY_TEXT.replace('onder vermelding van {betalingskenmerk}', 'onder vermelding van de omschrijving {betalingskenmerk}') }), formatDate);
    assert.equal(custom, plain);
  });
  test('a text of your own is filled in', () => {
    const text = nb(paymentText(modelFor({ payText: 'Betaal {bedrag} voor {vervaldatum} onder {nummer} ({kenmerk}) aan {iban}.' }), formatDate));
    assert.equal(text, 'Betaal € 121,00 voor 24 mrt 2026 onder 2026-0007 (Order 9) aan NL00 TEST 0000 0000 00.');
  });
  test('a paid invoice always says it is paid', () => {
    const text = paymentText(modelFor({ payText: 'Betaal maar' }, invoiceSale({ status: 'paid', paidDate: '2026-03-12' })), formatDate);
    assert.equal(text, 'Deze factuur is betaald op 12 mrt 2026. Dank u wel!');
  });
  test('the mail uses your subject and text, with the payment text as a field', () => {
    const raw = defaultMail(modelFor({ mailSubject: 'Uw factuur {nummer}', mailBody: 'Dag {klant},\n\nZie bijlage ({bedrag}).\n\n{betaaltekst}\n\nGroet, {bedrijf}\n\n' }));
    const mail = { ...raw, body: nb(raw.body) };
    assert.equal(mail.subject, 'Uw factuur 2026-0007');
    assert.ok(mail.body.startsWith('Dag Klant BV,\n\nZie bijlage (€ 121,00).\n\nWij verzoeken u vriendelijk het bedrag vóór'));
    assert.ok(mail.body.endsWith('Groet, Mijn Bedrijf'));
    assert.equal(mail.to, 'klant@example.com');
  });
  test('only a subject set: the text stays the built-in one, and the other way round', () => {
    const base = defaultMail(modelFor());
    const onlySubject = defaultMail(modelFor({ mailSubject: 'Factuur!' }));
    assert.equal(onlySubject.subject, 'Factuur!');
    assert.equal(onlySubject.body, base.body);
    const onlyBody = defaultMail(modelFor({ mailBody: 'Hoi' }));
    assert.equal(onlyBody.subject, base.subject);
    assert.equal(onlyBody.body, 'Hoi');
  });
  test('the built-in mail written with fields gives the built-in mail', () => {
    const base = defaultMail(modelFor());
    const custom = defaultMail(modelFor({ mailSubject: DEFAULT_MAIL_SUBJECT, mailBody: DEFAULT_MAIL_BODY }));
    assert.deepEqual(custom, base);
  });
});

describe('texts about btw on the invoice', () => {
  test('under the KOR your own statement replaces ours', () => {
    assert.deepEqual(modelFor({ kor: true }).notes, [KOR_STATEMENT]);
    assert.deepEqual(modelFor({ kor: true, korText: 'KOR van toepassing.' }).notes, ['KOR van toepassing.']);
  });
  test('the text for 0% btw appears only without KOR and at 0%', () => {
    const zero = invoiceSale({ vatRate: 0 });
    assert.deepEqual(modelFor({ zeroText: 'Btw verlegd' }, zero).notes, ['Btw verlegd']);
    assert.deepEqual(modelFor({ zeroText: 'Btw verlegd' }).notes, []);
    assert.deepEqual(modelFor({ zeroText: 'Btw verlegd', kor: true }, zero).notes, [KOR_STATEMENT]);
    assert.deepEqual(modelFor({}, zero).notes, []);
  });
});

describe('invoice numbers', () => {
  const entries = [sale({ number: '2026-0003' }), sale({ number: '2026-0001' }), sale({ number: '2025-0099' }), sale({ number: 'handmatig' })];
  test('the standard format is unchanged', () => {
    assert.equal(nextNumber(entries, 2026), '2026-0004');
    assert.equal(nextNumber(entries, 2027), '2027-0001');
  });
  test('other formats and digits', () => {
    const own = [sale({ number: 'F-2026/12' }), sale({ number: 'F-2025/40' }), sale({ number: '2026-0099' })];
    assert.equal(nextNumber(own, 2026, { format: 'F-{jaar}/{nr}', digits: 2 }), 'F-2026/13');
    assert.equal(nextNumber(own, 2026, { format: 'F-{jaar}/{nr}', digits: 4 }), 'F-2026/0013');
    assert.equal(nextNumber([], 2026, { format: '{nr}', digits: 3 }), '001');
  });
  test('year after the number, and numbers that continue over the years without a year', () => {
    const own = [sale({ number: '12-2026' }), sale({ number: '40-2025' })];
    assert.equal(nextNumber(own, 2026, { format: '{nr}-{jaar}', digits: 2 }), '13-2026');
    assert.equal(nextNumber(own, 2027, { format: '{nr}-{jaar}', digits: 2 }), '01-2027');
    const plain = [sale({ number: 'F0041' }), sale({ number: 'F0007' })];
    assert.equal(nextNumber(plain, 2027, { format: 'F{nr}' }), 'F0042');
  });
  test('a start number counts only in its own year', () => {
    assert.equal(nextNumber(entries, 2026, { start: 27, startYear: 2026 }), '2026-0027');
    assert.equal(nextNumber(entries, 2026, { start: 2, startYear: 2026 }), '2026-0004');
    assert.equal(nextNumber(entries, 2027, { start: 27, startYear: 2026 }), '2027-0001');
  });
  test('the format with special characters in the numbers matches literally', () => {
    assert.equal(nextNumber([sale({ number: 'A.1' }), sale({ number: 'AB1' })], 2026, { format: 'A.{nr}', digits: 1 }), 'A.2');
  });
  test('nextInvoiceNumber reads the settings of the company', () => {
    const data = dataWith({ entries });
    Object.assign(data.company, { numberFormat: 'INV{nr}', numberDigits: 3 });
    assert.equal(nextInvoiceNumber(data, 2026), 'INV001');
  });
  test('formatProblem refuses what cannot be a number', () => {
    for (const bad of ['', '{jaar}', '{nr}{nr}', '{jaar}-{jaar}-{nr}', '{nr} {x}', 'F {nr}', '{nr}#', 'a{b', '{nr}}']) assert.notEqual(formatProblem(bad), '', bad);
    for (const good of ['{nr}', '{jaar}-{nr}', 'F-{jaar}/{nr}', 'INV.{nr}_{jaar}']) assert.equal(formatProblem(good), '', good);
    assert.notEqual(formatProblem('ABCDEFGHIJKLMNOPQRSTUVWX{nr}', 8), '');
  });
});

describe('schema 10', () => {
  test('older data gets the built-in behaviour', () => {
    const old = JSON.parse(JSON.stringify(dataWith()));
    old.schemaVersion = 9;
    for (const key of ['payText', 'mailSubject', 'mailBody', 'korText', 'zeroText', 'numberFormat', 'numberDigits', 'numberStart', 'numberStartYear']) delete old.company[key];
    const data = parseData(migrate(old));
    assert.equal(data.schemaVersion, 10);
    assert.deepEqual([data.company.payText, data.company.mailSubject, data.company.mailBody, data.company.korText, data.company.zeroText], ['', '', '', '', '']);
    assert.deepEqual([data.company.numberFormat, data.company.numberDigits, data.company.numberStart, data.company.numberStartYear], ['{jaar}-{nr}', 4, 1, 0]);
  });
  test('the texts and number settings survive reading', () => {
    const data = dataWith();
    Object.assign(data.company, { payText: 'Betaal {bedrag}', mailSubject: 'S', mailBody: 'B', korText: 'K', zeroText: 'Z', numberFormat: 'F-{nr}', numberDigits: 3, numberStart: 12, numberStartYear: 2026 });
    const back = parseData(JSON.parse(JSON.stringify(data))).company;
    assert.deepEqual([back.payText, back.mailSubject, back.mailBody, back.korText, back.zeroText, back.numberFormat, back.numberDigits, back.numberStart, back.numberStartYear], ['Betaal {bedrag}', 'S', 'B', 'K', 'Z', 'F-{nr}', 3, 12, 2026]);
  });
  test('a number format that cannot work and texts that are too long are refused', () => {
    for (const patch of [{ numberFormat: 'zonder nummer' }, { numberDigits: 9 }, { numberDigits: 0 }, { numberStart: 0 }, { payText: 'x'.repeat(601) }, { mailBody: 'x'.repeat(3001) }]) {
      const data = dataWith();
      Object.assign(data.company, patch);
      assert.throws(() => parseData(JSON.parse(JSON.stringify(data))), Error, JSON.stringify(patch).slice(0, 40));
    }
  });
});
