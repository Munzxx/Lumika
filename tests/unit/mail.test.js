import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { defaultMail } from '../../src/js/domain/mail.js';
import { invoiceModel } from '../../src/js/domain/invoice.js';
import { MailError, sendGmail } from '../../src/js/mail/gmail.js';
import { base64Lines, base64Url, buildMessage, encodeHeader, isMailAddress, safeFileName } from '../../src/js/mail/mime.js';
import { dataWith, sale } from './helpers.js';

const pdf = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34, 0x0a, 0xe2, 0xe3, 0xcf, 0xd3, 0x00, 0xff]);
const message = (overrides = {}) => buildMessage({ to: 'klant@example.com', subject: 'Factuur 1', body: 'Hallo', attachment: { name: 'factuur-1.pdf', bytes: pdf }, boundary: 'abc', ...overrides });

/** Splits a built message into its headers and decoded parts, the way a mail program would read it. */
function parse(text) {
  const [headers] = text.split('\r\n\r\n');
  const boundary = /boundary="([^"]+)"/.exec(headers)[1];
  const parts = text.split(`--${boundary}`).slice(1, -1).map((p) => p.replace(/^\r\n/, ''));
  const decoded = parts.map((part) => {
    const [head, ...rest] = part.split('\r\n\r\n');
    return { head, bytes: Buffer.from(rest.join('\r\n\r\n').replace(/\s+/g, ''), 'base64') };
  });
  return { headers, boundary, decoded };
}

describe('mail addresses', () => {
  test('accepts one plain address', () => {
    assert.equal(isMailAddress('naam@bedrijf.nl'), true);
    assert.equal(isMailAddress('  naam.achter+tag@sub.bedrijf.nl '), true);
  });
  test('refuses lists, names, line breaks and missing parts', () => {
    for (const bad of ['', 'naam', 'naam@bedrijf', 'a@b.nl, c@d.nl', 'a@b.nl;c@d.nl', 'Naam <a@b.nl>', 'a@b.nl\r\nBcc: x@y.nl', 'a b@c.nl', '"a"@b.nl', undefined]) {
      assert.equal(isMailAddress(bad), false, String(bad));
    }
  });
});

describe('mail encoding', () => {
  test('base64Lines wraps at 76 characters and round-trips', () => {
    const bytes = Uint8Array.from({ length: 300 }, (_, i) => i % 256);
    const text = base64Lines(bytes);
    assert.ok(text.split('\r\n').every((line) => line.length <= 76));
    assert.deepEqual(Uint8Array.from(Buffer.from(text.replace(/\s+/g, ''), 'base64')), bytes);
  });
  test('base64Url has no +, / or = and decodes to the same text', () => {
    const text = 'Zie bijlage: €≥~~??>>';
    const url = base64Url(text);
    assert.ok(!/[+/=]/.test(url));
    assert.equal(Buffer.from(url, 'base64url').toString('utf8'), text);
  });
  test('a plain subject stays as it is, an accented one becomes encoded words', () => {
    assert.equal(encodeHeader('Factuur 2026-0001'), 'Factuur 2026-0001');
    const coded = encodeHeader('Factuur voor café');
    assert.match(coded, /^=\?UTF-8\?B\?[A-Za-z0-9+/=]+\?=$/);
    assert.equal(Buffer.from(/\?B\?(.+)\?=/.exec(coded)[1], 'base64').toString('utf8'), 'Factuur voor café');
  });
  test('a long non-ASCII subject is split in several encoded words that decode to the whole text', () => {
    const subject = 'Factuur voor één lange opdracht met nogal véél accenten én eurotekens € in de titel';
    const coded = encodeHeader(subject);
    const words = coded.split('\r\n ');
    assert.ok(words.length > 1);
    assert.ok(words.every((w) => w.length <= 75));
    assert.equal(words.map((w) => Buffer.from(/\?B\?(.+)\?=/.exec(w)[1], 'base64').toString('utf8')).join(''), subject);
  });
  test('line breaks in a header value are removed, so no header can be added', () => {
    const coded = encodeHeader('Onderwerp\r\nBcc: boef@example.com');
    assert.ok(!coded.includes('\n') && !coded.includes('\r'));
  });
  test('file names only keep safe characters', () => {
    assert.equal(safeFileName('factuur 2026/0001 "x".pdf'), 'factuur-2026-0001-x-.pdf');
    assert.equal(safeFileName(''), 'bijlage');
  });
});

describe('buildMessage', () => {
  test('has the right headers and one text part and one PDF part', () => {
    const { headers, decoded } = parse(message());
    assert.match(headers, /^MIME-Version: 1.0$/m);
    assert.match(headers, /^To: klant@example.com$/m);
    assert.match(headers, /^Subject: Factuur 1$/m);
    assert.match(headers, /^Content-Type: multipart\/mixed; boundary="lumika-abc"$/m);
    assert.equal(decoded.length, 2);
    assert.match(decoded[0].head, /Content-Type: text\/plain; charset=UTF-8/);
    assert.match(decoded[1].head, /Content-Type: application\/pdf; name="factuur-1.pdf"/);
    assert.match(decoded[1].head, /Content-Disposition: attachment; filename="factuur-1.pdf"/);
  });
  test('the attachment arrives byte for byte, also with binary bytes', () => {
    assert.deepEqual(Uint8Array.from(parse(message()).decoded[1].bytes), pdf);
  });
  test('the body keeps its text, accents and line breaks (as CRLF)', () => {
    const { decoded } = parse(message({ body: 'Beste Zoë,\n\nbedankt €5\r\nGroet' }));
    assert.equal(decoded[0].bytes.toString('utf8'), 'Beste Zoë,\r\n\r\nbedankt €5\r\nGroet');
  });
  test('text that looks like a boundary or a header cannot end or change the message', () => {
    const { decoded, headers } = parse(message({ body: '--lumika-abc\r\nBcc: boef@example.com\r\n\r\n--lumika-abc--' }));
    assert.equal(decoded.length, 2);
    assert.ok(!/Bcc/.test(headers));
    assert.match(decoded[0].bytes.toString('utf8'), /Bcc: boef/); // it is only text in the body
  });
  test('a subject with a line break cannot add a header', () => {
    const { headers } = parse(message({ subject: 'Hoi\r\nBcc: boef@example.com' }));
    assert.ok(!/^Bcc:/m.test(headers));
  });
  test('a bad address is refused', () => {
    assert.throws(() => message({ to: 'a@b.nl\r\nBcc: x@y.nl' }), /e-mailadres/);
    assert.throws(() => message({ to: '' }), /e-mailadres/);
  });
});

describe('sendGmail', () => {
  const reply = (status, body = {}) => async () => ({ ok: status >= 200 && status < 300, status, json: async () => body });
  const send = (fetchImpl) => sendGmail({ token: 'tok', message: message(), fetchImpl });
  const code = async (fetchImpl) => {
    try {
      await send(fetchImpl);
    } catch (error) {
      assert.ok(error instanceof MailError);
      return error.code;
    }
    return 'sent';
  };

  test('posts the base64url message with the token and returns the id', async () => {
    let seen;
    const result = await send(async (url, init) => {
      seen = { url, init };
      return { ok: true, status: 200, json: async () => ({ id: 'abc123' }) };
    });
    assert.equal(result.id, 'abc123');
    assert.equal(seen.url, 'https://gmail.googleapis.com/gmail/v1/users/me/messages/send');
    assert.equal(seen.init.method, 'POST');
    assert.equal(seen.init.headers.Authorization, 'Bearer tok');
    const raw = JSON.parse(seen.init.body).raw;
    assert.equal(Buffer.from(raw, 'base64url').toString('utf8'), message());
  });
  test('maps the answers of Gmail to clear errors', async () => {
    assert.equal(await code(async () => { throw new TypeError('network'); }), 'offline');
    assert.equal(await code(reply(401)), 'auth');
    assert.equal(await code(reply(403, { error: { message: 'Gmail API has not been used in project 1 before or it is disabled.', errors: [{ reason: 'accessNotConfigured' }] } })), 'api-off');
    assert.equal(await code(reply(403, { error: { errors: [{ reason: 'rateLimitExceeded' }] } })), 'limit');
    assert.equal(await code(reply(403, { error: { message: 'Insufficient Permission' } })), 'denied');
    assert.equal(await code(reply(429)), 'limit');
    assert.equal(await code(reply(400, { error: { message: 'Invalid To header' } })), 'rejected');
    assert.equal(await code(reply(500)), 'failed');
  });
  test('an answer that is not JSON still gives a clear error', async () => {
    assert.equal(await code(async () => ({ ok: false, status: 403, json: async () => { throw new SyntaxError('x'); } })), 'denied');
  });
  test('the messages are Dutch and say that nothing was sent when that is certain', async () => {
    await assert.rejects(() => send(async () => { throw new TypeError('x'); }), /niet verstuurd/);
  });
});

describe('default mail text', () => {
  const data = dataWith({ company: { name: 'Testbedrijf', iban: 'NL00TEST0000000000', kor: false, payDays: 14 } });
  const entry = sale({ number: '2026-0001', party: 'Klant BV', date: '2026-03-02', due: '2026-03-16', amount: 100_00, vatRate: 21, invoice: { delivery: '2026-03-02', buyer: { address: '', city: '', email: 'klant@example.com', btw: '' }, lines: [{ desc: 'Advies', qty100: 100, unit: 100_00 }] } });
  test('subject, address and body use the invoice', () => {
    const mail = defaultMail(invoiceModel(data, entry));
    assert.equal(mail.to, 'klant@example.com');
    assert.equal(mail.subject, 'Factuur 2026-0001 van Testbedrijf');
    assert.match(mail.body, /^Beste Klant BV,/);
    assert.match(mail.body, /factuur 2026-0001 van 2 mrt 2026/);
    assert.match(mail.body, /121,00/);
    assert.match(mail.body, /vóór 16 mrt 2026/);
    assert.match(mail.body, /NL00 TEST 0000 0000 00/);
    assert.match(mail.body, /Met vriendelijke groet,\nTestbedrijf$/);
  });
  test('without a company name or e-mail address nothing is made up', () => {
    const bare = dataWith({ company: { name: '', kor: false, payDays: 14 } });
    const plain = sale({ ...entry, invoice: { ...entry.invoice, buyer: { address: '', city: '', email: '', btw: '' } } });
    const mail = defaultMail(invoiceModel(bare, plain));
    assert.equal(mail.to, '');
    assert.equal(mail.subject, 'Factuur 2026-0001');
    assert.ok(mail.body.endsWith('Met vriendelijke groet,'));
  });
  test('a paid invoice says thanks instead of asking for payment', () => {
    const mail = defaultMail(invoiceModel(data, { ...entry, status: 'paid', paidDate: '2026-03-05' }));
    assert.match(mail.body, /betaald op 5 mrt 2026/);
    assert.ok(!/verzoeken/.test(mail.body));
  });
});
