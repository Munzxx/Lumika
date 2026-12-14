import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { formatDate } from '../../src/js/core/dates.js';
import { paymentText } from '../../src/js/domain/invoice.js';
import { invoicePdf, wrapText } from '../../src/js/pdf/invoice.js';
import { textWidth } from '../../src/js/pdf/metrics.js';
import { PdfDocument, hexText, jpegFromDataUrl, jpegInfo } from '../../src/js/pdf/writer.js';

const asText = (bytes) => Array.from(bytes, (b) => String.fromCharCode(b)).join('');
const line = (desc, quantity, unit, amount, extra = {}) => ({ desc, quantity, unit, amount, date: '', vat: 21, ...extra });
const model = (patch = {}) => ({
  number: '2026-0001',
  ref: '',
  reference: 'RF3520260001',
  date: '2026-03-10',
  delivery: '2026-03-09',
  due: '2026-03-24',
  paid: false,
  paidDate: '',
  seller: { name: 'Mijn Bedrijf', street: 'Weg 2', city: '9999 ZZ Stad', kvk: '12345678', btw: 'NL000000000B01', email: 'info@example.com', phone: '0612345678', iban: 'NL00TEST0000000000', logo: '' },
  buyer: { name: 'Klant BV', address: 'Straat 1', city: '1234 AB Plaats', email: '', btw: '' },
  kor: false,
  lines: [line('Advies', '2,5', 100_00, 250_00)],
  totals: { net: 250_00, vat: 52_50, gross: 302_50, rate: 21 },
  notes: [],
  ...patch,
});

describe('pdf writer', () => {
  test('text is written as WinAnsi hex: ASCII, Latin-1 letters, euro sign, and a question mark for the rest', () => {
    assert.equal(hexText('A1'), '<4131>');
    assert.equal(hexText('é€'), '<e980>');
    assert.equal(hexText('a–b'), '<619662>');
    assert.equal(hexText('日'), '<3f>');
  });
  test('the file has a header, a trailer and a cross-reference table whose offsets point at the objects', () => {
    const doc = new PdfDocument({ title: 'Test', author: 'Mark' });
    const page = doc.addPage();
    page.text('Hallo (wereld) \\ ok', 50, 50, { size: 12 });
    page.line(50, 60, 200, 60);
    page.rect(50, 70, 100, 20);
    const text = asText(doc.toBytes());
    assert.ok(text.startsWith('%PDF-1.4\n'));
    assert.ok(text.endsWith('%%EOF\n'));
    const start = Number(/startxref\n(\d+)\n/.exec(text)[1]);
    assert.ok(text.slice(start).startsWith('xref\n'));
    const entries = [...text.slice(start).matchAll(/(\d{10}) 00000 n /g)].map((m) => Number(m[1]));
    assert.equal(entries.length, 7); // catalog, pages, two fonts, info, one page and its content
  });
  test('every object starts where the table says it does', () => {
    const doc = new PdfDocument({ title: 'Test' });
    doc.addPage().text('een', 10, 20);
    doc.addPage().text('twee', 10, 20);
    const text = asText(doc.toBytes());
    const table = text.slice(Number(/startxref\n(\d+)\n/.exec(text)[1]));
    const offsets = [...table.matchAll(/(\d{10}) 00000 n /g)].map((m) => Number(m[1]));
    offsets.forEach((offset, i) => assert.ok(text.slice(offset).startsWith(`${i + 1} 0 obj\n`), `object ${i + 1}`));
    assert.match(text, /\/Count 2 /);
  });
  test('brackets and backslashes in a text cannot break the file, because text is hex', () => {
    const doc = new PdfDocument();
    doc.addPage().text(') Tj (evil', 10, 20);
    assert.ok(!asText(doc.toBytes()).includes('evil'));
  });
});

describe('text measuring and wrapping', () => {
  test('widths follow the font metrics', () => {
    assert.equal(textWidth('i', 10), 2.22);
    assert.ok(textWidth('Mooi', 10, true) > textWidth('Mooi', 10, false));
    assert.equal(textWidth('é', 10), textWidth('e', 10));
  });
  test('wraps at word boundaries and keeps every line within the width', () => {
    const lines = wrapText('Dit is een nogal lange omschrijving van een regel op de factuur', 120, 10);
    assert.ok(lines.length > 2);
    for (const text of lines) assert.ok(textWidth(text, 10) <= 120.01, text);
    assert.equal(lines.join(' '), 'Dit is een nogal lange omschrijving van een regel op de factuur');
  });
  test('a word that is too long is cut, and new lines in the text are kept', () => {
    const lines = wrapText('ABCDEFGHIJKLMNOPQRSTUVWXYZABCDEFGHIJKLMNOPQRSTUVWXYZ', 60, 10);
    assert.ok(lines.length > 1);
    assert.equal(lines.join(''), 'ABCDEFGHIJKLMNOPQRSTUVWXYZABCDEFGHIJKLMNOPQRSTUVWXYZ');
    assert.deepEqual(wrapText('regel een\nregel twee', 300, 10), ['regel een', 'regel twee']);
  });
});

describe('invoice pdf', () => {
  test('a short invoice is one page and holds the numbers that matter', () => {
    const bytes = invoicePdf(model());
    const text = asText(bytes);
    assert.match(text, /\/Count 1 /);
    assert.ok(text.includes(hexText('Factuur 2026-0001')));
    assert.ok(text.includes(hexText('Subtotaal')));
    assert.ok(text.includes(hexText('21% btw')));
    assert.ok(text.includes(hexText('2,5 x')));
    assert.ok(text.includes(hexText('21%')));
    assert.ok(text.includes(hexText('KVK: 12345678')));
    assert.ok(text.includes(hexText('Bank: NL00 TEST 0000 0000 00')));
    assert.ok(text.includes(hexText('0612345678')));
    assert.ok(text.includes(hexText('Leverdatum:')));
    assert.ok(!text.includes(hexText('Kenmerk:')));
  });
  test('under the KOR there is only a total', () => {
    const text = asText(invoicePdf(model({ kor: true, totals: { net: 250_00, vat: 0, gross: 250_00, rate: 0 } })));
    assert.ok(text.includes(hexText('Totaal')));
    assert.ok(!text.includes(hexText('Subtotaal')));
    assert.ok(!text.includes(hexText('Btw')));
  });
  test('many lines flow onto more pages, each with a page number', () => {
    const lines = Array.from({ length: 60 }, (_, i) => line(`Regel ${i + 1}`, '1', 10_00, 10_00));
    const text = asText(invoicePdf(model({ lines })));
    const pages = Number(/\/Count (\d+) /.exec(text)[1]);
    assert.ok(pages >= 2);
    assert.ok(text.includes(hexText(`Factuur 2026-0001 · pagina ${pages} van ${pages}`)));
    assert.ok(text.includes(hexText('Regel 60')));
  });
  test('the header of the table is repeated on a following page', () => {
    const lines = Array.from({ length: 60 }, (_, i) => line(`Regel ${i + 1}`, '1', 10_00, 10_00));
    const text = asText(invoicePdf(model({ lines })));
    assert.ok(text.split(hexText('Omschrijving')).length - 1 >= 2);
  });
  test('the delivery date is only printed when it differs from the invoice date', () => {
    assert.ok(!asText(invoicePdf(model({ delivery: '2026-03-10' }))).includes(hexText('Leverdatum:')));
  });
  test('a reference of its own and a date under a line are printed in full', () => {
    const text = asText(invoicePdf(model({ ref: 'Order 42', lines: [line('Advies', '1', 10_00, 10_00, { date: '2026-12-09' })] })));
    assert.ok(text.includes(hexText('Kenmerk:')));
    assert.ok(text.includes(hexText('Order 42')));
    assert.ok(text.includes(hexText('Datum: 9 december 2026')));
  });
  test('the payment request, with the structured reference, is printed line by line', () => {
    const m = model();
    const text = asText(invoicePdf(m));
    const lines = wrapText(paymentText(m, formatDate), 495.28, 9);
    assert.ok(lines.length >= 2);
    for (const printed of lines) assert.ok(text.includes(hexText(printed)), printed);
    assert.match(lines.join(' '), /omschrijving RF35 2026 0001/);
  });
});

describe('logo in the pdf', () => {
  // The smallest JPEG header with a frame of 20 x 10 pixels and 3 components (not a picture, but what the writer reads).
  const header = (width, height, components = 3) => Uint8Array.from([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x11, 0x08, height >> 8, height & 255, width >> 8, width & 255, components, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1, 0xff, 0xd9]);
  const dataUrl = (bytes) => `data:image/jpeg;base64,${Buffer.from(bytes).toString('base64')}`;
  test('jpegInfo reads size and components, and refuses what is not a JPEG', () => {
    assert.deepEqual(jpegInfo(header(20, 10)), { width: 20, height: 10, components: 3 });
    assert.deepEqual(jpegInfo(header(300, 120, 1)), { width: 300, height: 120, components: 1 });
    assert.equal(jpegInfo(new Uint8Array([1, 2, 3, 4])), null);
    assert.equal(jpegInfo(header(20, 10, 4)), null);
    assert.equal(jpegInfo(header(0, 10)), null);
  });
  test('jpegFromDataUrl only takes a base64 JPEG data URL', () => {
    assert.deepEqual(Array.from(jpegFromDataUrl(dataUrl(header(20, 10)))), Array.from(header(20, 10)));
    assert.equal(jpegFromDataUrl('data:image/png;base64,AAAA'), null);
    assert.equal(jpegFromDataUrl('data:image/jpeg;base64,not base64!'), null);
    assert.equal(jpegFromDataUrl(''), null);
  });
  test('a logo becomes an image object that the page draws, and the file stays valid', () => {
    const text = asText(invoicePdf(model({ seller: { ...model().seller, logo: dataUrl(header(200, 80)) } })));
    assert.match(text, /\/Subtype \/Image \/Width 200 \/Height 80 \/ColorSpace \/DeviceRGB \/BitsPerComponent 8 \/Filter \/DCTDecode \/Length 23 /);
    assert.match(text, /\/XObject << \/Im0 \d+ 0 R >>/);
    assert.match(text, / \/Im0 Do Q/);
    const xref = Number(/startxref\n(\d+)\n/.exec(text)[1]);
    assert.ok(text.slice(xref).startsWith('xref\n0 '));
    const count = Number(/xref\n0 (\d+)\n/.exec(text)[1]);
    const offsets = [...text.slice(xref).matchAll(/(\d{10}) 00000 n /g)].map((m) => Number(m[1]));
    assert.equal(offsets.length, count - 1);
    offsets.forEach((offset, i) => assert.ok(text.slice(offset).startsWith(`${i + 1} 0 obj`), `object ${i + 1}`));
  });
  test('a logo that is not a usable JPEG is left out and the invoice is still made', () => {
    const text = asText(invoicePdf(model({ seller: { ...model().seller, logo: 'data:image/jpeg;base64,AAAA' } })));
    assert.ok(!text.includes('/Subtype /Image'));
    assert.match(text, /\/Count 1 /);
  });
});
