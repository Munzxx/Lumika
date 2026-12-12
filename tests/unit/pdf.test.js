import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { invoicePdf, wrapText } from '../../src/js/pdf/invoice.js';
import { textWidth } from '../../src/js/pdf/metrics.js';
import { PdfDocument, hexText } from '../../src/js/pdf/writer.js';

const asText = (bytes) => Array.from(bytes, (b) => String.fromCharCode(b)).join('');
const line = (desc, quantity, unit, amount) => ({ desc, quantity, unit, amount });
const model = (patch = {}) => ({
  number: '2026-0001',
  date: '2026-03-10',
  delivery: '2026-03-09',
  due: '2026-03-24',
  paid: false,
  paidDate: '',
  seller: { name: 'Mijn Bedrijf', street: 'Weg 2', city: '9999 ZZ Stad', kvk: '12345678', btw: 'NL000000000B01', email: 'info@example.com', iban: 'NL00TEST0000000000' },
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
    assert.ok(text.includes(hexText('2026-0001')));
    assert.ok(text.includes(hexText('Totaal incl. btw')));
    assert.ok(text.includes(hexText('Btw 21%')));
  });
  test('under the KOR there is only a total', () => {
    const text = asText(invoicePdf(model({ kor: true, totals: { net: 250_00, vat: 0, gross: 250_00, rate: 0 } })));
    assert.ok(text.includes(hexText('Totaal')));
    assert.ok(!text.includes(hexText('Totaal excl. btw')));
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
});
