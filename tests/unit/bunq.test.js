import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { webcrypto } from 'node:crypto';
import worker from '../../worker/src/index.js';
import { BankError, amsterdamDay, connect, fetchPayments, paymentToLine, readAccounts, refreshAccounts, signBody, userIdOf, cleanProxyUrl } from '../../src/js/bank/bunq.js';
import { mockBunq, payment } from '../helpers/mock-bunq.js';

const subtle = webcrypto.subtle;
const PROXY = 'https://lumika-test.example.workers.dev';

/** The browser's fetch, wired to the Worker, whose own fetch is wired to the mock bunq. */
function wire(mock, env = {}) {
  const upstream = (url, init) => mock.handle(new Request(url, init));
  const calls = [];
  const fetchImpl = (url, init) => {
    calls.push({ url: String(url), init });
    return worker.fetch(new Request(url, init), env, undefined, upstream);
  };
  return { fetchImpl, calls };
}

const PAYMENTS = [
  payment(5001, '2026-11-02 10:00:00.000000', '-12.34', 'Testwinkel', 'Kantoorspullen'),
  payment(5002, '2026-11-03 08:30:00.000000', '250.00', 'Klant Een', 'Factuur 12'),
  payment(5003, '2026-11-04 23:30:00.000000', '-9.99', 'Testhosting', 'Abonnement NL00TEST1234567890'),
  payment(5004, '2026-10-20 12:00:00.000000', '-1.00', 'Oude betaling', 'Voor het begin'),
  payment(5005, '2026-11-05 12:00:00.000000', '-4.00', 'Dollar BV', 'Buitenland', 'USD'),
];

describe('bunq connection through the Worker', () => {
  it('connects, signs with the registered key and lists accounts', async () => {
    const mock = mockBunq({ apiKey: 'test-api-key', payments: PAYMENTS });
    const { fetchImpl } = wire(mock);
    const result = await connect({ proxy: PROXY, apiKey: ' test-api-key ', fetchImpl, subtle });
    assert.equal(result.accounts.length, 1);
    assert.deepEqual(result.accounts[0], { id: 1001, description: 'Zakelijk', currency: 'EUR', status: 'ACTIVE', last4: '6789' });
    assert.equal(result.credentials.apiKey, 'test-api-key');
    assert.ok(result.credentials.privateKey.length > 500);
    assert.ok(!JSON.stringify(result.accounts).includes('NL00TEST0123456789'), 'the IBAN is not kept');
  });

  it('works for an API-key user whose id sits in requested_by_user', async () => {
    const mock = mockBunq({ apiKey: 'k', payments: PAYMENTS, userKind: 'apikey' });
    const { fetchImpl } = wire(mock);
    const { accounts } = await connect({ proxy: PROXY, apiKey: 'k', fetchImpl, subtle });
    assert.equal(accounts[0].id, 1001);
  });

  it('says which step failed when the API key is wrong', async () => {
    const mock = mockBunq({ apiKey: 'right', payments: [] });
    const { fetchImpl } = wire(mock);
    await assert.rejects(connect({ proxy: PROXY, apiKey: 'wrong', fetchImpl, subtle }), (error) => {
      assert.ok(error instanceof BankError);
      assert.equal(error.step, 'device');
      assert.match(error.message, /Invalid API key/);
      assert.ok(!error.message.includes('wrong'), 'the key is never part of a message');
      return true;
    });
  });

  it('refuses an address that is not the Worker, and reports a missing connection', async () => {
    const other = async () => new Response(JSON.stringify({ hello: 'world' }));
    await assert.rejects(connect({ proxy: PROXY, apiKey: 'k', fetchImpl: other, subtle }), /niet de Lumika-Worker/);
    const offline = async () => {
      throw new TypeError('Failed to fetch');
    };
    await assert.rejects(connect({ proxy: PROXY, apiKey: 'k', fetchImpl: offline, subtle }), /geen verbinding/);
  });

  it('a signature made with another key is refused by bunq', async () => {
    const mock = mockBunq({ apiKey: 'k', payments: [] });
    const { fetchImpl } = wire(mock);
    const { credentials } = await connect({ proxy: PROXY, apiKey: 'k', fetchImpl, subtle });
    const forged = await signBody(credentials.privateKey, '{"secret":"k"}', subtle);
    assert.ok(forged.length > 100);
    const other = await subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign']);
    const otherPkcs8 = Buffer.from(await subtle.exportKey('pkcs8', other.privateKey)).toString('base64');
    await assert.rejects(refreshAccounts({ ...credentials, privateKey: otherPkcs8 }, { fetchImpl, subtle }), /Invalid request signature/);
  });
});

describe('fetching payments', () => {
  async function setup(payments = PAYMENTS, apiKey = 'k') {
    const mock = mockBunq({ apiKey, payments });
    const wired = wire(mock);
    const { credentials } = await connect({ proxy: PROXY, apiKey, fetchImpl: wired.fetchImpl, subtle });
    return { mock, ...wired, credentials };
  }

  it('turns payments into bank lines from the start date on', async () => {
    const { credentials, fetchImpl } = await setup();
    const result = await fetchPayments(credentials, 1001, '2026-11-01', { fetchImpl, subtle });
    assert.deepEqual(result.lines.map((l) => l.key), ['bunq:5003', 'bunq:5002', 'bunq:5001']);
    const hosting = result.lines[0];
    assert.equal(hosting.amount, -999);
    assert.equal(hosting.date, '2026-11-05', '23:30 UTC is the next day in the Netherlands');
    assert.equal(hosting.desc, 'Abonnement [IBAN]', 'an IBAN in the text is masked');
    assert.equal(result.lines[1].amount, 25000);
    assert.equal(result.issues.length, 1);
    assert.match(result.issues[0], /niet in euro/);
    assert.equal(result.newestCreated, '2026-11-05 12:00:00.000000');
  });

  it('follows the pages until the start date', async () => {
    const many = Array.from({ length: 450 }, (_, i) => payment(6000 + i, '2026-11-10 10:00:00.000000', '-1.00', `Winkel ${i}`, 'x'));
    many.push(payment(5990, '2026-01-01 10:00:00.000000', '-1.00', 'Oud', 'x'));
    const { credentials, fetchImpl, mock } = await setup(many);
    const result = await fetchPayments(credentials, 1001, '2026-11-01', { fetchImpl, subtle });
    assert.equal(result.lines.length, 450);
    assert.equal(new Set(result.lines.map((l) => l.key)).size, 450);
    assert.equal(result.pages, 3);
    assert.equal(mock.log.filter((l) => l.includes('/payment')).length, 3);
  });

  it('opens a new session for every fetch and never sends the API key in a URL', async () => {
    const { credentials, fetchImpl, calls } = await setup();
    await fetchPayments(credentials, 1001, '2026-11-01', { fetchImpl, subtle });
    await fetchPayments(credentials, 1001, '2026-11-01', { fetchImpl, subtle });
    assert.ok(calls.every((c) => !c.url.includes('k=')));
    assert.ok(calls.filter((c) => c.url.endsWith('/bunq/v1/session-server')).length >= 3);
  });

  it('refuses a missing account', async () => {
    const { credentials, fetchImpl } = await setup();
    await assert.rejects(fetchPayments(credentials, Number.NaN, '2026-11-01', { fetchImpl, subtle }), /kies eerst een rekening/);
  });
});

describe('reading bunq data', () => {
  it('reads amounts strictly and dates in the Netherlands', () => {
    assert.equal(paymentToLine(payment(1, '2026-11-02 10:00:00.1', '-0.05', 'A', 'b')).line.amount, -5);
    assert.ok(paymentToLine(payment(1, '2026-11-02 10:00:00', '1,000.5.1', 'A', 'b')).issue);
    assert.ok(paymentToLine(payment(1, '2026-11-02 10:00:00', '0.00', 'A', 'b')).issue);
    assert.ok(paymentToLine(payment(1, 'gisteren', '-1.00', 'A', 'b')).issue);
    assert.ok(paymentToLine({ amount: { currency: 'EUR', value: '1.00' } }).issue);
    assert.equal(amsterdamDay('2026-07-01 22:30:00.000000'), '2026-07-02', 'summer time is UTC+2');
    assert.equal(amsterdamDay('2026-12-01 22:30:00.000000'), '2026-12-01', 'winter time is UTC+1');
    assert.equal(amsterdamDay('2026-13-45 10:00:00'), '');
  });

  it('keeps only the last four digits of an IBAN and skips closed accounts', () => {
    const accounts = readAccounts({ Response: [
      { MonetaryAccountBank: { id: 1, status: 'ACTIVE', description: 'A', currency: 'EUR', alias: [{ type: 'EMAIL', value: 'a@b.nl' }, { type: 'IBAN', value: 'NL00TEST0000001234' }] } },
      { MonetaryAccountSavings: { id: 2, status: 'CANCELLED', description: 'B', currency: 'EUR', alias: [] } },
      { Something: {} },
    ] });
    assert.deepEqual(accounts.map((a) => [a.id, a.last4, a.status]), [[1, '1234', 'ACTIVE'], [2, '', 'CANCELLED']]);
  });

  it('finds the user id in each shape of session answer', () => {
    assert.equal(userIdOf({ Response: [{ UserPerson: { id: 4 } }] }), 4);
    assert.equal(userIdOf({ Response: [{ UserCompany: { id: 5 } }] }), 5);
    assert.equal(userIdOf({ Response: [{ UserApiKey: { id: 9, granted_by_user: { UserPerson: { id: 6 } } } }] }), 6);
    assert.equal(userIdOf({ Response: [{ Id: { id: 1 } }] }), null);
  });

  it('checks the address of the Worker', () => {
    assert.equal(cleanProxyUrl('https://x.workers.dev/').url, 'https://x.workers.dev');
    assert.ok(cleanProxyUrl('http://x.workers.dev').error);
    assert.ok(cleanProxyUrl('x.workers.dev').error);
    assert.ok(cleanProxyUrl('https://x.workers.dev/path').error);
    assert.equal(cleanProxyUrl('http://localhost:8787').url, 'http://localhost:8787');
  });
});
