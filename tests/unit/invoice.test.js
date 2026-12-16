import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { formatDate } from '../../src/js/core/dates.js';
import { formatMoney } from '../../src/js/core/money.js';
import { calcYear } from '../../src/js/domain/ledger.js';
import { KOR_STATEMENT, formatIban, formatQuantity, invoiceModel, invoiceNet, isInvoice, lineAmount, missingCompanyDetails, parseQuantity, paymentText } from '../../src/js/domain/invoice.js';
import { migrate, parseData } from '../../src/js/store/schema.js';
import { dataWith, sale } from './helpers.js';

const line = (desc, qty100, unit) => ({ desc, qty100, unit });
const invoiceSale = (overrides = {}, invoice = {}) =>
  sale({
    number: '2026-0001',
    party: 'Klant BV',
    amount: 250_00,
    invoice: { delivery: '2026-03-09', buyer: { address: 'Straat 1', city: '1234 AB Plaats', email: 'klant@example.com', btw: '' }, lines: [line('Advies', 250, 100_00)], ...invoice },
    ...overrides,
  });

describe('invoice amounts', () => {
  test('a line is quantity times unit price in whole cents', () => {
    assert.equal(lineAmount(line('x', 250, 100_00)), 250_00);
    assert.equal(lineAmount(line('x', 100, 49_95)), 49_95);
  });
  test('half cents round away from zero, also for a discount line', () => {
    assert.equal(lineAmount(line('x', 150, 1)), 2); // 1.5 cents
    assert.equal(lineAmount(line('x', 150, -1)), -2);
    assert.equal(lineAmount(line('x', 1, 49)), 0); // 0.49 cents
  });
  test('the net total is the sum of the rounded lines', () => {
    // b is 1,5 x 3,33 = 4,995, which rounds to 5,00
    assert.equal(invoiceNet([line('a', 100, 10_00), line('b', 150, 3_33), line('korting', 100, -5_00)]), 10_00);
  });
  test('quantities are parsed and shown with up to two decimals', () => {
    assert.equal(parseQuantity('2'), 200);
    assert.equal(parseQuantity('1,5'), 150);
    assert.equal(parseQuantity('1.25'), 125);
    for (const bad of ['', '0', '0,00', '-1', '1,234', 'abc', '1e3', '1,']) assert.ok(Number.isNaN(parseQuantity(bad)), bad);
    assert.equal(formatQuantity(100), '1');
    assert.equal(formatQuantity(250), '2,5');
    assert.equal(formatQuantity(125), '1,25');
    assert.equal(formatQuantity(5), '0,05');
  });
});

describe('invoice model', () => {
  test('shows the lines, the btw worked out from the net total, and the dates', () => {
    const data = dataWith({ entries: [invoiceSale()] });
    data.company = { ...data.company, name: 'Mijn Bedrijf', street: 'Weg 2', city: '9999 ZZ Stad', kvk: '12345678', btw: 'NL000000000B01', payDays: 14 };
    const model = invoiceModel(data, data.entries[0]);
    assert.equal(model.number, '2026-0001');
    assert.deepEqual(model.totals, { net: 250_00, vat: 52_50, gross: 302_50, rate: 21 });
    assert.deepEqual(model.lines, [{ desc: 'Advies', quantity: '2,5', unit: 100_00, amount: 250_00, date: '', vat: 21 }]);
    assert.equal(model.delivery, '2026-03-09');
    assert.equal(model.due, '2026-03-24');
    assert.equal(model.buyer.name, 'Klant BV');
    assert.equal(model.seller.btw, 'NL000000000B01');
    assert.deepEqual(model.notes, []);
  });
  test('without a delivery date the invoice date is used', () => {
    const data = dataWith({ entries: [invoiceSale({}, { delivery: '' })] });
    assert.equal(invoiceModel(data, data.entries[0]).delivery, '2026-03-10');
  });
  test('under the KOR there is no btw and the statement is printed', () => {
    const data = dataWith({ entries: [invoiceSale()] });
    data.company.kor = true;
    const model = invoiceModel(data, data.entries[0]);
    assert.deepEqual(model.totals, { net: 250_00, vat: 0, gross: 250_00, rate: 0 });
    assert.equal(model.notes[0], KOR_STATEMENT);
  });
  test('the invoice note and the standing note of the business are printed after each other', () => {
    const data = dataWith({ entries: [invoiceSale({}, { note: 'Btw verlegd naar afnemer' })] });
    data.company.invoiceNote = 'Bedankt voor je opdracht';
    assert.deepEqual(invoiceModel(data, data.entries[0]).notes, ['Btw verlegd naar afnemer', 'Bedankt voor je opdracht']);
  });
  test('the amount on the invoice equals what the reports count for the sale', () => {
    const data = dataWith({ entries: [invoiceSale()] });
    const year = calcYear(data, 2026, { kor: false });
    assert.equal(year.turnover, invoiceModel(data, data.entries[0]).totals.net);
  });
  test('a sale without lines is not an invoice', () => {
    assert.equal(isInvoice(sale()), false);
    assert.equal(isInvoice(invoiceSale()), true);
  });
});

describe('payment text and details', () => {
  const model = (patch = {}) => ({ number: '2026-0001', reference: '', due: '2026-03-24', paid: false, paidDate: '', seller: { iban: '', email: '' }, totals: { gross: 302_50 }, ...patch });
  test('asks for payment by the due date with the invoice number', () => {
    assert.equal(paymentText(model(), formatDate), `Wij verzoeken u vriendelijk het bovenstaande bedrag van ${formatMoney(302_50)} vóór ${formatDate('2026-03-24')} te voldoen onder vermelding van het factuurnummer 2026-0001.`);
  });
  test('names the IBAN, the payment reference and the e-mail address when there are any', () => {
    const text = paymentText(model({ reference: 'RF3520260001', seller: { iban: 'NL00 TEST 0000 0000 00', email: 'info@example.com' } }), formatDate);
    assert.match(text, /te voldoen op onze bankrekening NL00 TEST 0000 0000 00 onder vermelding van de omschrijving RF35 2026 0001\./);
    assert.match(text, /Voor vragen kunt u contact opnemen per e-mail\.$/);
  });
  test('in a mail the amount is not repeated as "bovenstaande"', () => {
    const text = paymentText(model(), formatDate, { inMail: true });
    assert.match(text, /^Wij verzoeken u vriendelijk het bedrag vóór /);
    assert.ok(!text.includes('bovenstaande'));
  });
  test('says so when the invoice is paid', () => {
    assert.match(paymentText(model({ paid: true, paidDate: '2026-03-12' }), formatDate), /betaald op/);
    assert.equal(paymentText(model({ paid: true }), formatDate), 'Deze factuur is betaald. Dank u wel!');
  });
  test('an IBAN is shown in groups of four', () => {
    assert.equal(formatIban('nl00test0000000000'), 'NL00 TEST 0000 0000 00');
    assert.equal(formatIban('geen iban'), 'geen iban');
  });
  test('lists what is missing in the company details', () => {
    const company = { name: '', street: '', city: '', kvk: '', btw: '', kor: false };
    assert.deepEqual(missingCompanyDetails(company), ['bedrijfsnaam', 'adres', 'postcode en plaats', 'KvK-nummer', 'btw-nummer']);
    assert.deepEqual(missingCompanyDetails({ ...company, kor: true }), ['bedrijfsnaam', 'adres', 'postcode en plaats', 'KvK-nummer']);
    assert.deepEqual(missingCompanyDetails({ name: 'A', street: 'B', city: 'C', kvk: '1', btw: 'NL1', kor: false }), []);
  });
});

describe('invoice in the stored data', () => {
  test('an invoice survives reading and writing', () => {
    const data = dataWith({ entries: [invoiceSale({}, { note: 'Let op', sentAt: 1_700_000_000_000 })] });
    const back = parseData(JSON.parse(JSON.stringify(data)));
    assert.deepEqual(back.entries[0].invoice, data.entries[0].invoice);
  });
  test('an invoice needs at least one line', () => {
    const data = dataWith({ entries: [invoiceSale({}, { lines: [] })] });
    assert.throws(() => parseData(JSON.parse(JSON.stringify(data))), /minstens één regel/);
  });
  test('quantity and unit price must be whole numbers, the quantity above zero', () => {
    for (const bad of [line('x', 0, 100), line('x', 1.5, 100), line('x', 100, 1.5), line('x', 100, '5')]) {
      const data = dataWith({ entries: [invoiceSale({}, { lines: [bad] })] });
      assert.throws(() => parseData(JSON.parse(JSON.stringify(data))), /geheel getal|bereik/);
    }
  });
  test('a sale without an invoice is unchanged', () => {
    const data = dataWith({ entries: [sale()] });
    assert.equal('invoice' in parseData(JSON.parse(JSON.stringify(data))).entries[0], false);
  });
  test('version 7 data migrates to 8 with the new fields empty', () => {
    const old = JSON.parse(JSON.stringify(dataWith({ contacts: [{ id: 'c1', name: 'K', type: 'klant', kvk: '', btw: '', email: '', note: '' }] })));
    old.schemaVersion = 7;
    for (const key of ['street', 'city', 'email', 'iban', 'invoiceNote']) delete old.company[key];
    const data = parseData(migrate(old));
    assert.equal(data.schemaVersion, 10);
    assert.deepEqual([data.company.street, data.company.city, data.company.email, data.company.iban, data.company.invoiceNote], ['', '', '', '', '']);
    assert.deepEqual([data.contacts[0].address, data.contacts[0].city], ['', '']);
  });
  test('version 8 data migrates to 9 with the new fields empty', () => {
    const old = JSON.parse(JSON.stringify(dataWith({ entries: [invoiceSale()] })));
    old.schemaVersion = 8;
    delete old.company.phone;
    delete old.company.logo;
    const data = parseData(migrate(old));
    assert.equal(data.schemaVersion, 10);
    assert.deepEqual([data.company.phone, data.company.logo], ['', '']);
    assert.equal('ref' in data.entries[0].invoice, false);
    assert.equal('date' in data.entries[0].invoice.lines[0], false);
  });
  test('the reference of the invoice and the date of a line survive reading', () => {
    const data = dataWith({ entries: [invoiceSale({}, { ref: 'Order 42', lines: [{ ...line('Advies', 100, 100_00), date: '2026-03-09' }, line('Los', 100, 5_00)] })] });
    const back = parseData(JSON.parse(JSON.stringify(data))).entries[0].invoice;
    assert.equal(back.ref, 'Order 42');
    assert.equal(back.lines[0].date, '2026-03-09');
    assert.equal('date' in back.lines[1], false);
  });
  test('a date on a line must be a real date', () => {
    const data = dataWith({ entries: [invoiceSale({}, { lines: [{ ...line('x', 100, 100), date: '2026-02-31' }] })] });
    assert.throws(() => parseData(JSON.parse(JSON.stringify(data))), /datum/i);
  });
  test('the logo must be a JPEG data URL of a limited size', () => {
    const withLogo = (logo) => {
      const data = JSON.parse(JSON.stringify(dataWith()));
      data.company.logo = logo;
      return data;
    };
    assert.equal(parseData(withLogo('data:image/jpeg;base64,/9j/4AAQ')).company.logo, 'data:image/jpeg;base64,/9j/4AAQ');
    for (const bad of ['data:image/png;base64,AAAA', 'https://example.com/logo.jpg', 'data:image/jpeg;base64,<script>', `data:image/jpeg;base64,${'A'.repeat(260_000)}`]) {
      assert.throws(() => parseData(withLogo(bad)), /logo|lang|tekens/i, bad.slice(0, 40));
    }
  });
  test('the model carries the reference, the structured payment reference, the phone and the logo', () => {
    const data = dataWith({ entries: [invoiceSale({}, { ref: 'Order 42', lines: [{ ...line('Advies', 100, 100_00), date: '2026-03-09' }] })] });
    data.company = { ...data.company, phone: '0612345678', logo: 'data:image/jpeg;base64,/9j/4AAQ' };
    const model = invoiceModel(data, data.entries[0]);
    assert.equal(model.ref, 'Order 42');
    assert.equal(model.reference, 'RF3120260001');
    assert.equal(model.seller.phone, '0612345678');
    assert.equal(model.seller.logo, 'data:image/jpeg;base64,/9j/4AAQ');
    assert.equal(model.lines[0].date, '2026-03-09');
  });
});
