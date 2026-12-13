// Builds an e-mail message with one attachment (the invoice PDF) in the standard internet format (RFC 5322 / MIME),
// and encodes it the way the Gmail API wants it. Plain data in, plain text out, so it can be tested without a browser.
//
// Safety: a header value can never contain a line break, or a typed subject could add headers (header injection).
// The recipient is one plain address. The body and the attachment are base64, so no text in them can end the message early.

const ADDRESS = /^[^\s@,;<>"()[\]\\:]+@[^\s@,;<>"()[\]\\:]+\.[^\s@,;<>"()[\]\\:]+$/;
const encoder = new TextEncoder();

/** True for one plain e-mail address such as naam@bedrijf.nl (no name part, no list). */
export const isMailAddress = (value) => ADDRESS.test(String(value ?? '').trim());

/** Standard base64 of bytes, split in lines of 76 characters as mail requires. */
export function base64Lines(bytes) {
  let text = '';
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(text).replace(/.{76}(?=.)/g, '$&\r\n');
}

/** URL-safe base64 without padding, which is how the Gmail API takes the whole message. */
export function base64Url(text) {
  const bytes = encoder.encode(text);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

/** A header value on one line. Text with non-ASCII characters becomes an encoded word (RFC 2047), in pieces of at most 45 bytes. */
export function encodeHeader(value) {
  const text = String(value ?? '').replace(/[\r\n]+/g, ' ').trim();
  if (/^[\x20-\x7e]*$/.test(text)) return text;
  const words = [];
  let piece = '';
  for (const char of text) {
    if (encoder.encode(piece + char).length > 45) {
      words.push(piece);
      piece = '';
    }
    piece += char;
  }
  if (piece) words.push(piece);
  return words.map((word) => `=?UTF-8?B?${btoa(String.fromCharCode(...encoder.encode(word)))}?=`).join('\r\n ');
}

/** A file name that is safe inside a quoted header: letters, digits and a few signs only. */
export const safeFileName = (name) => String(name ?? 'bijlage').replace(/[^A-Za-z0-9._-]+/g, '-').slice(0, 80) || 'bijlage';

/**
 * The complete message as text with CRLF line ends.
 * @param {{to: string, subject: string, body: string, attachment: {name: string, bytes: Uint8Array, type?: string}, boundary?: string}} m
 */
export function buildMessage({ to, subject, body, attachment, boundary }) {
  const address = String(to ?? '').trim();
  if (!isMailAddress(address)) throw new Error('Geen geldig e-mailadres.');
  const edge = `lumika-${String(boundary ?? Math.random().toString(36).slice(2)).replace(/[^A-Za-z0-9]/g, '')}`;
  const text = String(body ?? '').replace(/\r\n|\r|\n/g, '\r\n');
  const name = safeFileName(attachment.name);
  return [
    'MIME-Version: 1.0',
    `To: ${address}`,
    `Subject: ${encodeHeader(subject)}`,
    `Content-Type: multipart/mixed; boundary="${edge}"`,
    '',
    `--${edge}`,
    'Content-Type: text/plain; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
    '',
    base64Lines(encoder.encode(text)),
    `--${edge}`,
    `Content-Type: ${attachment.type ?? 'application/pdf'}; name="${name}"`,
    'Content-Transfer-Encoding: base64',
    `Content-Disposition: attachment; filename="${name}"`,
    '',
    base64Lines(attachment.bytes),
    `--${edge}--`,
    '',
  ].join('\r\n');
}
