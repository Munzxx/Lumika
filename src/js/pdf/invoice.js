// Draws an invoice model (domain/invoice.js) as an A4 PDF. Several pages when there are many lines: the table header
// is repeated and every page has a footer with the page number.

import { formatDate, formatDateLong } from '../core/dates.js';
import { formatMoney } from '../core/money.js';
import { formatIban, paymentText } from '../domain/invoice.js';
import { textWidth } from './metrics.js';
import { PdfDocument, jpegFromDataUrl } from './writer.js';

const MARGIN = 50;
const LEFT = MARGIN;
const RIGHT = 595.28 - MARGIN;
const BOTTOM = 790; // last baseline of the content; the footer sits below
const MUTED = 0.4;
const LIGHT = 0.8;
const DESC_X = LEFT + 38;
const SENDER_X = 340;
const LOGO_BOX = { width: 170, height: 64 };
// Columns of the table: quantity and description on the left, then the price, the line total and the btw rate (right aligned).
// Under the KOR there is no btw column.
const columns = (kor) => (kor ? { unit: 450, total: RIGHT } : { unit: 385, total: 470, vat: RIGHT });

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

/** The block with the details of the seller, top right: name in bold, address, contact, registration numbers, bank. */
function sellerBlock(seller) {
  const groups = [
    [seller.street, seller.city],
    [seller.email, seller.phone],
    [seller.kvk && `KVK: ${seller.kvk}`, seller.btw && `Btw: ${seller.btw}`, seller.iban && `Bank: ${formatIban(seller.iban)}`],
  ].map((group) => group.filter(Boolean)).filter((group) => group.length > 0);
  return { name: seller.name, groups };
}

const buyerLines = (buyer) => [buyer.address, buyer.city, buyer.btw && `Btw ${buyer.btw}`].filter(Boolean);

/**
 * Draws one invoice on new pages of `doc`. `images` remembers logos that are already in the document, so a PDF with
 * many invoices of the same seller holds the logo once.
 */
function drawInvoice(doc, model, images) {
  const firstPage = doc.pages.length;
  const col = columns(model.kor);
  const descWidth = (model.kor ? col.unit - 60 : col.unit - 62) - DESC_X;
  let page = doc.addPage();

  // Logo, top left.
  let logo = null;
  if (images.has(model.seller.logo)) logo = images.get(model.seller.logo);
  else {
    const logoBytes = jpegFromDataUrl(model.seller.logo);
    logo = logoBytes ? doc.addImage(logoBytes) : null;
    images.set(model.seller.logo, logo);
  }
  if (logo) {
    const scale = Math.min(LOGO_BOX.width / logo.width, LOGO_BOX.height / logo.height, 1);
    page.image(logo, LEFT, 44, logo.width * scale, logo.height * scale);
  }

  // The seller, top right.
  const seller = sellerBlock(model.seller);
  let sellerY = 58;
  page.text(seller.name, SENDER_X, sellerY, { size: 10, bold: true });
  for (const group of seller.groups) {
    sellerY += 6;
    for (const text of group) {
      sellerY += 12;
      page.text(text, SENDER_X, sellerY, { size: 9 });
    }
  }

  // The customer, top left, where the window of an envelope is.
  let buyerY = 152;
  page.text(model.buyer.name, LEFT, buyerY, { size: 10, bold: true });
  for (const text of buyerLines(model.buyer)) {
    buyerY += 13;
    page.text(text, LEFT, buyerY, { size: 10 });
  }

  // Title with the dates on the right.
  let y = Math.max(buyerY + 70, sellerY + 40, 290);
  page.text(`Factuur ${model.number}`, LEFT, y, { size: 20 });
  const meta = [['Factuurdatum:', formatDate(model.date)], ['Vervaldatum:', formatDate(model.due)]];
  if (model.delivery !== model.date) meta.splice(1, 0, ['Leverdatum:', formatDate(model.delivery)]);
  let metaY = y - 8;
  for (const [label, value] of meta) {
    page.text(label, 400, metaY, { size: 9, bold: true });
    page.text(value, RIGHT, metaY, { size: 9, align: 'right' });
    metaY += 12;
  }
  if (model.ref) {
    page.text('Kenmerk:', LEFT, y + 18, { size: 9, bold: true });
    page.text(model.ref, LEFT + 50, y + 18, { size: 9 });
    y += 6;
  }
  y = Math.max(y + 36, metaY + 22);

  const tableHeader = () => {
    page.text('Omschrijving', DESC_X, y, { size: 9, bold: true });
    page.text('Bedrag', col.unit, y, { size: 9, bold: true, align: 'right' });
    page.text('Totaal', col.total, y, { size: 9, bold: true, align: 'right' });
    if (col.vat) page.text('Btw', col.vat, y, { size: 9, bold: true, align: 'right' });
    page.line(LEFT, y + 6, RIGHT, y + 6, { width: 0.8 });
    y += 24;
  };
  const newPage = () => {
    page = doc.addPage();
    y = MARGIN + 14;
    tableHeader();
  };

  tableHeader();
  for (const line of model.lines) {
    const wrapped = wrapText(line.desc || '-', descWidth, 9.5);
    const height = wrapped.length * 12 + (line.date ? 12 : 0);
    if (y + height > BOTTOM) newPage();
    page.text(`${line.quantity} x`, LEFT, y, { size: 9.5 });
    page.text(formatMoney(line.unit), col.unit, y, { size: 9.5, align: 'right' });
    page.text(formatMoney(line.amount), col.total, y, { size: 9.5, align: 'right' });
    if (col.vat) page.text(`${line.vat}%`, col.vat, y, { size: 9.5, align: 'right' });
    for (const text of wrapped) {
      page.text(text, DESC_X, y, { size: 9.5 });
      y += 12;
    }
    if (line.date) {
      page.text(`Datum: ${formatDateLong(line.date)}`, DESC_X, y, { size: 9 });
      y += 12;
    }
    page.line(LEFT, y - 2, RIGHT, y - 2, { width: 0.4, color: LIGHT });
    y += 14;
  }

  // Totals. Under the KOR there is only a total.
  const totals = model.kor
    ? [['Totaal', formatMoney(model.totals.gross), true]]
    : [['Subtotaal', formatMoney(model.totals.net), false], [`${model.totals.rate}% btw`, formatMoney(model.totals.vat), false], ['Totaal', formatMoney(model.totals.gross), true]];
  if (y + totals.length * 17 + 10 > BOTTOM) newPage();
  for (const [label, value, strong] of totals) {
    if (strong) page.line(col.unit - 100, y - 12, col.total, y - 12, { width: 0.8 });
    page.text(label, col.unit, y, { size: 9.5, bold: strong, align: 'right' });
    page.text(value, col.total, y, { size: 9.5, bold: strong, align: 'right' });
    y += 17;
  }

  // The request to pay and the notes, under a line.
  y += 22;
  const paragraphs = [paymentText(model, formatDate), ...model.notes];
  let first = true;
  for (const paragraph of paragraphs) {
    const wrapped = wrapText(paragraph, RIGHT - LEFT, 9);
    if (y + wrapped.length * 11.5 + (first ? 12 : 0) > BOTTOM) newPage();
    if (first) {
      page.line(LEFT, y - 14, RIGHT, y - 14, { width: 0.8 });
      first = false;
    }
    for (const text of wrapped) {
      page.text(text, LEFT, y, { size: 9 });
      y += 11.5;
    }
    y += 6;
  }

  // With more than one page every page of this invoice says which it is.
  const own = doc.pages.slice(firstPage);
  if (own.length > 1) {
    own.forEach((p, i) => {
      p.line(LEFT, 808, RIGHT, 808, { width: 0.4, color: LIGHT });
      p.text(model.seller.name, LEFT, 822, { size: 8, color: MUTED });
      p.text(`Factuur ${model.number} · pagina ${i + 1} van ${own.length}`, RIGHT, 822, { size: 8, color: MUTED, align: 'right' });
    });
  }
}

/** One invoice as PDF bytes. */
export function invoicePdf(model) {
  const doc = new PdfDocument({ title: `Factuur ${model.number}`, author: model.seller.name });
  drawInvoice(doc, model, new Map());
  return doc.toBytes();
}

/** Several invoices after each other in one PDF (each starts on a new page). */
export function invoicesPdf(models) {
  if (models.length === 1) return invoicePdf(models[0]);
  const doc = new PdfDocument({ title: `${models.length} facturen`, author: models[0]?.seller.name ?? '' });
  const images = new Map();
  for (const model of models) drawInvoice(doc, model, images);
  return doc.toBytes();
}
