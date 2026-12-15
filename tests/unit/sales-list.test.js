import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { invoicesPdf, invoicePdf } from '../../src/js/pdf/invoice.js';
import { hexText } from '../../src/js/pdf/writer.js';
import { markPaid, saleStatus, salesByIds, salesCsv } from '../../src/js/domain/sales-list.js';
import { dataWith, sale } from './helpers.js';

const TODAY = '2026-11-08';

describe('sale status', () => {
  test('paid wins, then a passed due date makes it late, otherwise open', () => {
    assert.equal(saleStatus(sale({ status: 'paid', due: '2026-01-01' }), TODAY), 'paid');
    assert.equal(saleStatus(sale({ due: '2026-11-07' }), TODAY), 'late');
    assert.equal(saleStatus(sale({ due: '2026-11-08' }), TODAY), 'open');
    assert.equal(saleStatus(sale({ due: '' }), TODAY), 'open');
  });
});

describe('selected sales', () => {
  test('salesByIds keeps list order, skips unknown ids and expenses', () => {
    const a = sale();
    const b = sale();
    const data = dataWith({ entries: [a, { ...b, id: 'x', type: 'exp' }, b] });
    assert.deepEqual(salesByIds(data, [b.id, 'nope', 'x', a.id]).map((e) => e.id), [a.id, b.id]);
  });
  test('markPaid changes only open sales and keeps an earlier paid date', () => {
    const open = sale();
    const paid = sale({ status: 'paid', paidDate: '2026-02-02' });
    assert.equal(markPaid([open, paid], TODAY), 1);
    assert.equal(open.status, 'paid');
    assert.equal(open.paidDate, TODAY);
    assert.equal(paid.paidDate, '2026-02-02');
    assert.equal(markPaid([open, paid], TODAY), 0);
  });
});

describe('sales csv', () => {
  const invoice = { delivery: '2026-03-10', buyer: { address: '', city: '', email: '', btw: '' }, lines: [], ref: 'Order 7', sentAt: Date.UTC(2026, 2, 12, 10) };
  test('has a header and one row per sale with amounts in euros', () => {
    const text = salesCsv([sale({ number: '2026-0001', party: 'Klant; BV', amount: 100_00, invoice })], { kor: false, today: TODAY });
    const [header, row] = text.replace(/^\uFEFF/, '').split('\r\n');
    assert.ok(header.startsWith('Factuurnummer;Kenmerk;Factuurdatum'));
    assert.equal(row, '2026-0001;Order 7;2026-03-10;2026-03-24;"Klant; BV";Werk;100,00;21,00;121,00;Verlopen;;2026-03-12');
  });
  test('under the KOR there is no btw, a paid sale shows its paid date, and formulas are defused', () => {
    const text = salesCsv([sale({ number: '1', party: '=SOM(A1)', amount: 50_00, status: 'paid', paidDate: '2026-04-01' })], { kor: true, today: TODAY });
    const row = text.split('\r\n')[1];
    assert.ok(row.includes(";'=SOM(A1);"));
    assert.ok(row.includes(';50,00;0,00;50,00;Betaald;2026-04-01;'));
  });
});

describe('one pdf with several invoices', () => {
  const asText = (bytes) => Array.from(bytes, (b) => String.fromCharCode(b)).join('');
  const line = { desc: 'Advies', quantity: '1', unit: 100_00, amount: 100_00, date: '', vat: 21 };
  const model = (number, extra = {}) => ({
    number, ref: '', reference: 'RF00', date: '2026-03-10', delivery: '2026-03-10', due: '2026-03-24', paid: false, paidDate: '',
    seller: { name: 'Mijn Bedrijf', street: '', city: '', kvk: '', btw: '', email: '', phone: '', iban: '', logo: '' },
    buyer: { name: `Klant ${number}`, address: '', city: '', email: '', btw: '' },
    kor: false, lines: [line], totals: { net: 100_00, vat: 21_00, gross: 121_00, rate: 21 }, notes: [], ...extra,
  });
  test('every invoice starts on its own page', () => {
    const text = asText(invoicesPdf([model('2026-0001'), model('2026-0002'), model('2026-0003')]));
    assert.match(text, /\/Count 3 /);
    for (const n of ['2026-0001', '2026-0002', '2026-0003']) assert.ok(text.includes(hexText(`Factuur ${n}`)));
  });
  test('one invoice gives the same file as invoicePdf', () => {
    assert.equal(asText(invoicesPdf([model('2026-0001')])), asText(invoicePdf(model('2026-0001'))));
  });
  test('page numbers count per invoice, not over the whole file', () => {
    const many = { lines: Array.from({ length: 60 }, (_, i) => ({ ...line, desc: `Regel ${i + 1}` })) };
    const text = asText(invoicesPdf([model('2026-0001'), model('2026-0002', many)]));
    const pages = Number(/\/Count (\d+) /.exec(text)[1]);
    assert.ok(pages >= 3);
    assert.ok(text.includes(hexText(`Factuur 2026-0002 · pagina 1 van ${pages - 1}`)));
    assert.ok(!text.includes(hexText('Factuur 2026-0001 · pagina')));
  });
});
