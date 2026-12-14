// A small PDF writer: A4 pages with text, lines, rectangles and JPEG images in the two standard fonts Helvetica and
// Helvetica-Bold. No library and no embedded fonts, so an invoice is a few kilobytes (plus the logo, if there is one). Coordinates are in points from the top left of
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

/** Width, height and colour components of a JPEG, read from its header, or null when it is not a usable JPEG. */
export function jpegInfo(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  let i = 2;
  while (i + 9 < bytes.length) {
    if (bytes[i] !== 0xff) return null;
    const marker = bytes[i + 1];
    if (marker === 0xff) {
      i += 1;
      continue;
    }
    if (marker === 0xd8 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) {
      i += 2;
      continue;
    }
    const size = (bytes[i + 2] << 8) | bytes[i + 3];
    const isFrame = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
    if (isFrame) {
      const height = (bytes[i + 5] << 8) | bytes[i + 6];
      const width = (bytes[i + 7] << 8) | bytes[i + 8];
      const components = bytes[i + 9];
      return width > 0 && height > 0 && (components === 1 || components === 3) ? { width, height, components } : null;
    }
    if (size < 2) return null;
    i += 2 + size;
  }
  return null;
}

/** The bytes of a `data:image/jpeg;base64,...` URL, or null. */
export function jpegFromDataUrl(dataUrl) {
  const match = /^data:image\/jpeg;base64,([A-Za-z0-9+/]+={0,2})$/.exec(String(dataUrl ?? ''));
  if (!match) return null;
  try {
    return Uint8Array.from(atob(match[1]), (char) => char.charCodeAt(0));
  } catch {
    return null;
  }
}

const num = (value) => (Math.round(value * 100) / 100).toString();
const gray = (value) => `${num(value)} ${num(value)} ${num(value)}`;
const rgb = (color) => (Array.isArray(color) ? color.map(num).join(' ') : gray(color ?? 0));

export class PdfPage {
  constructor(width, height) {
    this.width = width;
    this.height = height;
    this.ops = [];
    this.images = new Set();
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

  /** An image added to the document with PdfDocument.addImage, with its top left corner at (x, y) and drawn at this width and height. */
  image(image, x, y, width, height) {
    this.images.add(image.index);
    this.ops.push(`q ${num(width)} 0 0 ${num(height)} ${num(x)} ${num(this.height - y - height)} cm /Im${image.index} Do Q`);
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
    this.imageList = [];
  }

  /** Adds a JPEG (bytes) to the document. Returns what page.image() needs, or null when it is not a usable JPEG. */
  addImage(bytes) {
    const info = jpegInfo(bytes);
    if (!info) return null;
    const image = { index: this.imageList.length, bytes, ...info };
    this.imageList.push(image);
    return image;
  }

  addPage() {
    const page = new PdfPage(A4.width, A4.height);
    this.pages.push(page);
    return page;
  }

  /** The finished file. Object numbers: 1 catalog, 2 pages, 3 and 4 fonts, 5 info, then a page and its content per page, then the images. */
  toBytes() {
    const objects = [];
    const firstImage = 6 + this.pages.length * 2;
    const kids = this.pages.map((_, i) => `${6 + i * 2} 0 R`).join(' ');
    objects[1] = '<< /Type /Catalog /Pages 2 0 R >>';
    objects[2] = `<< /Type /Pages /Kids [${kids}] /Count ${this.pages.length} >>`;
    objects[3] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>';
    objects[4] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>';
    objects[5] = `<< /Title ${hexText(this.title)} /Author ${hexText(this.author)} /Producer ${hexText('Lumika')} >>`;
    this.pages.forEach((page, i) => {
      const content = page.ops.join('\n');
      const used = [...page.images].map((n) => `/Im${n} ${firstImage + n} 0 R`).join(' ');
      objects[6 + i * 2] = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${num(page.width)} ${num(page.height)}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >>${used ? ` /XObject << ${used} >>` : ''} >> /Contents ${7 + i * 2} 0 R >>`;
      objects[7 + i * 2] = `<< /Length ${content.length} >>\nstream\n${content}\nendstream`;
    });

    this.imageList.forEach((image, n) => {
      let data = '';
      for (let at = 0; at < image.bytes.length; at += 0x8000) data += String.fromCharCode(...image.bytes.subarray(at, at + 0x8000));
      objects[firstImage + n] = `<< /Type /XObject /Subtype /Image /Width ${image.width} /Height ${image.height} /ColorSpace /${image.components === 1 ? 'DeviceGray' : 'DeviceRGB'} /BitsPerComponent 8 /Filter /DCTDecode /Length ${image.bytes.length} >>\nstream\n${data}\nendstream`;
    });

    // Every character is one byte (text is ASCII, image data is a string of bytes), so offsets can be counted on the string.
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
