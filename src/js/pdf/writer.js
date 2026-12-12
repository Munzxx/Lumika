// A small PDF writer: A4 pages with text, lines and rectangles in the two standard fonts Helvetica and Helvetica-Bold.
// No library and no embedded fonts, so an invoice is a few kilobytes. Coordinates are in points from the top left of
// the page (the PDF itself counts from the bottom left; that is handled here). Text is written as hex strings in
// WinAnsi encoding, so nothing in a name or description can break the file.

import { textWidth } from './metrics.js';

export const A4 = { width: 595.28, height: 841.89 };

/** Characters outside Latin-1 that WinAnsi does have, with their code. */
const WIN_ANSI = { '€': 0x80, '‚': 0x82, '„': 0x84, '…': 0x85, '‘': 0x91, '’': 0x92, '“': 0x93, '”': 0x94, '•': 0x95, '–': 0x96, '—': 0x97, '™': 0x99 };

/** A text as WinAnsi bytes in hex. Characters the font does not have become a question mark. */
export function hexText(text) {
  let out = '';
  for (const char of String(text)) {
    const code = char.codePointAt(0);
    let byte = 0x3f;
    if (WIN_ANSI[char] !== undefined) byte = WIN_ANSI[char];
    else if (code >= 0x20 && code <= 0x7e) byte = code;
    else if (code >= 0xa0 && code <= 0xff) byte = code;
    out += byte.toString(16).padStart(2, '0');
  }
  return `<${out}>`;
}

const num = (value) => (Math.round(value * 100) / 100).toString();
const gray = (value) => `${num(value)} ${num(value)} ${num(value)}`;
const rgb = (color) => (Array.isArray(color) ? color.map(num).join(' ') : gray(color ?? 0));

export class PdfPage {
  constructor(width, height) {
    this.width = width;
    this.height = height;
    this.ops = [];
  }

  /** Text with its baseline at `y`. `align` says what `x` is: the left edge, the right edge or the middle. */
  text(text, x, y, { size = 10, bold = false, align = 'left', color = 0 } = {}) {
    if (text === '' || text === undefined || text === null) return;
    const width = textWidth(text, size, bold);
    const left = align === 'right' ? x - width : align === 'center' ? x - width / 2 : x;
    this.ops.push(`BT /${bold ? 'F2' : 'F1'} ${num(size)} Tf ${rgb(color)} rg 1 0 0 1 ${num(left)} ${num(this.height - y)} Tm ${hexText(text)} Tj ET`);
  }

  line(x1, y1, x2, y2, { width = 0.5, color = 0 } = {}) {
    this.ops.push(`${num(width)} w ${rgb(color)} RG ${num(x1)} ${num(this.height - y1)} m ${num(x2)} ${num(this.height - y2)} l S`);
  }

  /** A filled rectangle with its top left corner at (x, y). */
  rect(x, y, width, height, { fill = 0.95 } = {}) {
    this.ops.push(`${rgb(fill)} rg ${num(x)} ${num(this.height - y - height)} ${num(width)} ${num(height)} re f`);
  }
}

export class PdfDocument {
  constructor({ title = '', author = '' } = {}) {
    this.title = title;
    this.author = author;
    this.pages = [];
  }

  addPage() {
    const page = new PdfPage(A4.width, A4.height);
    this.pages.push(page);
    return page;
  }

  /** The finished file. Object numbers: 1 catalog, 2 pages, 3 and 4 fonts, 5 info, then a page and its content per page. */
  toBytes() {
    const objects = [];
    const kids = this.pages.map((_, i) => `${6 + i * 2} 0 R`).join(' ');
    objects[1] = '<< /Type /Catalog /Pages 2 0 R >>';
    objects[2] = `<< /Type /Pages /Kids [${kids}] /Count ${this.pages.length} >>`;
    objects[3] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>';
    objects[4] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>';
    objects[5] = `<< /Title ${hexText(this.title)} /Author ${hexText(this.author)} /Producer ${hexText('Lumika')} >>`;
    this.pages.forEach((page, i) => {
      const content = page.ops.join('\n');
      objects[6 + i * 2] = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${num(page.width)} ${num(page.height)}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${7 + i * 2} 0 R >>`;
      objects[7 + i * 2] = `<< /Length ${content.length} >>\nstream\n${content}\nendstream`;
    });

    // Everything is ASCII, so a character is a byte and offsets can be counted on the string.
    let body = '%PDF-1.4\n';
    const offsets = [];
    for (let n = 1; n < objects.length; n += 1) {
      offsets[n] = body.length;
      body += `${n} 0 obj\n${objects[n]}\nendobj\n`;
    }
    const xref = body.length;
    body += `xref\n0 ${objects.length}\n0000000000 65535 f \n`;
    for (let n = 1; n < objects.length; n += 1) body += `${String(offsets[n]).padStart(10, '0')} 00000 n \n`;
    body += `trailer\n<< /Size ${objects.length} /Root 1 0 R /Info 5 0 R >>\nstartxref\n${xref}\n%%EOF\n`;

    const bytes = new Uint8Array(body.length);
    for (let i = 0; i < body.length; i += 1) bytes[i] = body.charCodeAt(i);
    return bytes;
  }
}
