// Draws an invoice model (domain/invoice.js) as an A4 PDF. Several pages when there are many lines: the table header
// is repeated and every page has a footer with the page number.

import { formatDate } from '../core/dates.js';
import { formatMoney } from '../core/money.js';
import { formatIban, paymentText } from '../domain/invoice.js';
import { textWidth } from './metrics.js';
import { PdfDocument } from './writer.js';

const MARGIN = 50;
const LEFT = MARGIN;
const RIGHT = 595.28 - MARGIN;
const BOTTOM = 790; // last baseline of the content; the footer sits below
const MUTED = 0.4;
const LIGHT = 0.8;
// Columns of the table: description, quantity, unit price, amount (the last three are right aligned).
const COL = { qty: 330, unit: 420, amount: RIGHT };
const DESC_WIDTH = COL.qty - LEFT - 50;

/** Splits a text into lines that fit a width. Long words without a space are cut. */
export function wrapText(text, width, size, bold = false) {
  const out = [];
  for (const paragraph of String(text).split(/\r?\n/)) {
    let current = '';
    for (const word of paragraph.split(/\s+/).filter(Boolean)) {
      let rest = word;
      const attempt = current ? `${current} ${rest}` : rest;
      if (textWidth(attempt, size, bold) <= width) {
        current = attempt;
        continue;
      }
      if (current) out.push(current);
      current = '';
      while (textWidth(rest, size, bold) > width && rest.length > 1) {
        let cut = rest.length - 1;
        while (cut > 1 && textWidth(rest.slice(0, cut), size, bold) > width) cut -= 1;
        out.push(rest.slice(0, cut));
        rest = rest.slice(cut);
      }
      current = rest;
    }
    out.push(current);
  }
  return out;
}

const sellerLines = (seller) =>
  [seller.street, seller.city, seller.kvk && `KvK ${seller.kvk}`, seller.btw && `Btw ${seller.btw}`, seller.email, seller.iban && `IBAN ${formatIban(seller.iban)}`].filter(Boolean);

const buyerLines = (buyer) => [buyer.address, buyer.city, buyer.btw && `Btw ${buyer.btw}`].filter(Boolean);

/** The invoice as PDF bytes. */
export function invoicePdf(model) {
  const doc = new PdfDocument({ title: `Factuur ${model.number}`, author: model.seller.name });
  let page = doc.addPage();
  let y = MARGIN + 14;

  // Header: the seller on the left, the invoice details on the right.
  page.text(model.seller.name || 'Factuur', LEFT, y, { size: 16, bold: true });
  let leftY = y + 18;
  for (const text of sellerLines(model.seller)) {
    page.text(text, LEFT, leftY, { size: 9, color: MUTED });
    leftY += 12;
  }
  page.text('Factuur', RIGHT, y, { size: 22, bold: true, align: 'right' });
  const details = [['Factuurnummer', model.number], ['Factuurdatum', formatDate(model.date)], ['Leverdatum', formatDate(model.delivery)], ['Vervaldatum', formatDate(model.due)]];
  let rightY = y + 22;
  for (const [label, value] of details) {
    page.text(label, RIGHT - 110, rightY, { size: 9, color: MUTED, align: 'right' });
    page.text(value, RIGHT, rightY, { size: 9, align: 'right' });
    rightY += 12;
  }

  // The customer.
  y = Math.max(leftY, rightY) + 24;
  page.text('Factuur aan', LEFT, y, { size: 8, color: MUTED });
  y += 13;
  page.text(model.buyer.name, LEFT, y, { size: 11, bold: true });
  for (const text of buyerLines(model.buyer)) {
    y += 13;
    page.text(text, LEFT, y, { size: 10 });
  }
  y += 34;

  const tableHeader = () => {
    page.rect(LEFT, y - 11, RIGHT - LEFT, 18, { fill: 0.94 });
    page.text('Omschrijving', LEFT + 4, y + 1, { size: 9, bold: true });
    page.text('Aantal', COL.qty, y + 1, { size: 9, bold: true, align: 'right' });
    page.text('Prijs', COL.unit, y + 1, { size: 9, bold: true, align: 'right' });
    page.text('Bedrag', COL.amount - 4, y + 1, { size: 9, bold: true, align: 'right' });
    y += 22;
  };
  const newPage = () => {
    page = doc.addPage();
    y = MARGIN + 14;
    tableHeader();
  };

  tableHeader();
  for (const line of model.lines) {
    const wrapped = wrapText(line.desc || '-', DESC_WIDTH, 10);
    if (y + wrapped.length * 13 > BOTTOM) newPage();
    page.text(line.quantity, COL.qty, y, { size: 10, align: 'right' });
    page.text(formatMoney(line.unit), COL.unit, y, { size: 10, align: 'right' });
    page.text(formatMoney(line.amount), COL.amount - 4, y, { size: 10, align: 'right' });
    for (const text of wrapped) {
      page.text(text, LEFT + 4, y, { size: 10 });
      y += 13;
    }
    page.line(LEFT, y - 6, RIGHT, y - 6, { width: 0.4, color: LIGHT });
    y += 6;
  }

  // Totals. Under the KOR there is only a total.
  const totals = model.kor
    ? [['Totaal', formatMoney(model.totals.gross), true]]
    : [['Totaal excl. btw', formatMoney(model.totals.net), false], [`Btw ${model.totals.rate}%`, formatMoney(model.totals.vat), false], ['Totaal incl. btw', formatMoney(model.totals.gross), true]];
  if (y + totals.length * 16 + 10 > BOTTOM) newPage();
  y += 6;
  for (const [label, value, strong] of totals) {
    if (strong) page.line(COL.unit - 80, y - 11, RIGHT, y - 11, { width: 0.8 });
    page.text(label, COL.unit, y, { size: 10, bold: strong, align: 'right' });
    page.text(value, COL.amount - 4, y, { size: 10, bold: strong, align: 'right' });
    y += 16;
  }

  // Notes and the request to pay.
  y += 14;
  const paragraphs = [paymentText(model, formatDate), ...model.notes];
  for (const paragraph of paragraphs) {
    const wrapped = wrapText(paragraph, RIGHT - LEFT, 9.5);
    if (y + wrapped.length * 12 > BOTTOM) newPage();
    for (const text of wrapped) {
      page.text(text, LEFT, y, { size: 9.5 });
      y += 12;
    }
    y += 6;
  }

  // Footer on every page.
  const footer = [model.seller.name, model.seller.kvk && `KvK ${model.seller.kvk}`, model.seller.btw && `Btw ${model.seller.btw}`].filter(Boolean).join(' · ');
  doc.pages.forEach((p, i) => {
    p.line(LEFT, 808, RIGHT, 808, { width: 0.4, color: LIGHT });
    p.text(footer, LEFT, 822, { size: 8, color: MUTED });
    p.text(`Factuur ${model.number} · pagina ${i + 1} van ${doc.pages.length}`, RIGHT, 822, { size: 8, color: MUTED, align: 'right' });
  });
  return doc.toBytes();
}
