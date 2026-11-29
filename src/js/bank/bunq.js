// Reads transactions from a bunq account through the Lumika Worker (see worker/).
//
// Everything that matters happens here, in the person's browser: the key pair is made here, the
// requests are signed here and the answer is turned into bank lines here. The Worker only passes the
// calls on to bunq. The API key and the private key never leave the browser except in those calls.
//
// Read-only: only listing accounts and payments is used. No payment can be made with these calls.
//
// bunq documentation used: https://doc.bunq.com/basics/authentication (installation, device-server,
// session-server, signing of the request body with RSA SHA-256) and https://doc.bunq.com/basics/pagination.

import { parseExportAmount } from '../domain/import/amounts.js';
import { maskIban } from '../domain/import/bank.js';

export const BUNQ_STEPS = {
  worker: 'verbinding met de Worker',
  installation: 'registreren van de sleutel (installation)',
  device: 'registreren van het apparaat (device-server)',
  session: 'inloggen (session-server)',
  accounts: 'rekeningen ophalen',
  payments: 'transacties ophalen',
};

/** An error that says in which step it happened and what bunq said. Never contains a key. */
export class BankError extends Error {
  constructor(step, message) {
    super(`Bij ${BUNQ_STEPS[step] ?? step}: ${message}`);
    this.name = 'BankError';
    this.step = step;
  }
}

const SIGN_ALGORITHM = { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' };
const MAX_PAGES = 40; // 40 pages of 200 payments is far more than a year of a small business

// --- encoding ---------------------------------------------------------------------------------

const toBase64 = (buffer) => {
  let binary = '';
  for (const byte of new Uint8Array(buffer)) binary += String.fromCharCode(byte);
  return btoa(binary);
};
const fromBase64 = (text) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
const toPem = (spki) => `-----BEGIN PUBLIC KEY-----\n${toBase64(spki).replace(/(.{64})/g, '$1\n')}\n-----END PUBLIC KEY-----`;

/** A new RSA key pair: the private key as base64 PKCS#8 (kept in the browser), the public key as PEM (sent to bunq). */
export async function generateKeyPair(subtle = globalThis.crypto.subtle) {
  const pair = await subtle.generateKey({ ...SIGN_ALGORITHM, modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]) }, true, ['sign', 'verify']);
  return {
    privateKey: toBase64(await subtle.exportKey('pkcs8', pair.privateKey)),
    publicKey: toPem(await subtle.exportKey('spki', pair.publicKey)),
  };
}

/** The signature bunq wants in X-Bunq-Client-Signature: SHA-256 with PKCS#1 v1.5 over the exact body text, in base64. */
export async function signBody(privateKey, body, subtle = globalThis.crypto.subtle) {
  const key = await subtle.importKey('pkcs8', fromBase64(privateKey), SIGN_ALGORITHM, false, ['sign']);
  return toBase64(await subtle.sign(SIGN_ALGORITHM.name, key, new TextEncoder().encode(body)));
}

// --- transport --------------------------------------------------------------------------------

/** The address of the Worker without a trailing slash, or an error text for a person to read. */
export function cleanProxyUrl(input) {
  const text = String(input ?? '').trim().replace(/\/+$/, '');
  let url;
  try {
    url = new URL(text);
  } catch {
    return { error: 'Dit is geen geldig adres. Het begint met https://' };
  }
  const local = url.hostname === 'localhost' || url.hostname === '127.0.0.1';
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && local)) return { error: 'Het adres van de Worker moet met https:// beginnen.' };
  if (url.search || url.hash || (url.pathname !== '/' && url.pathname !== '')) return { error: 'Geef alleen het adres van de Worker op, zonder pad.' };
  return { url: url.origin };
}

function describeFailure(status, text) {
  try {
    const body = JSON.parse(text);
    const first = body?.Error?.[0];
    const message = first?.error_description_translated || first?.error_description;
    if (message) return `${message} (code ${status})`;
  } catch {
    // not JSON: fall through
  }
  return `onverwacht antwoord (code ${status})`;
}

/**
 * One call through the Worker.
 * @param {{proxy: string, fetchImpl?: typeof fetch, subtle?: SubtleCrypto}} link
 */
async function call(link, step, { method, path, token, body, privateKey, query = '' }) {
  const fetchImpl = link.fetchImpl ?? globalThis.fetch.bind(globalThis);
  const headers = { 'Cache-Control': 'no-cache', 'X-Bunq-Language': 'nl_NL', 'X-Bunq-Region': 'nl_NL', 'X-Bunq-Geolocation': '0 0 0 0 000' };
  if (token) headers['X-Bunq-Client-Authentication'] = token;
  let text;
  if (body !== undefined) {
    text = JSON.stringify(body);
    headers['Content-Type'] = 'application/json';
    if (privateKey) headers['X-Bunq-Client-Signature'] = await signBody(privateKey, text, link.subtle);
  }
  let response;
  try {
    response = await fetchImpl(`${link.proxy}/bunq${path}${query}`, { method, headers, body: text });
  } catch {
    throw new BankError('worker', 'geen verbinding. Controleer het adres van de Worker. Als dat klopt, laat deze pagina misschien geen verbindingen naar buiten toe.');
  }
  const answer = await response.text();
  if (!response.ok) throw new BankError(step, describeFailure(response.status, answer));
  try {
    return JSON.parse(answer);
  } catch {
    throw new BankError(step, 'het antwoord is niet te lezen.');
  }
}

/** The first object in a bunq answer that has this name, e.g. "Token". */
const pick = (answer, name) => (answer?.Response ?? []).map((item) => item?.[name]).find((value) => value !== undefined);

/** The user number a session belongs to; bunq names it differently for private, company and key users. */
export function userIdOf(answer) {
  for (const name of ['UserPerson', 'UserCompany']) {
    const user = pick(answer, name);
    if (Number.isInteger(user?.id)) return user.id;
  }
  const keyUser = pick(answer, 'UserApiKey');
  for (const side of ['requested_by_user', 'granted_by_user']) {
    for (const name of ['UserPerson', 'UserCompany']) {
      const id = keyUser?.[side]?.[name]?.id;
      if (Number.isInteger(id)) return id;
    }
  }
  return null;
}

// --- the bunq flow ----------------------------------------------------------------------------

/** @returns {Promise<{token: string, userId: number}>} a session to read with */
async function openSession(link, credentials) {
  const answer = await call(link, 'session', {
    method: 'POST', path: '/v1/session-server', token: credentials.installationToken, privateKey: credentials.privateKey, body: { secret: credentials.apiKey },
  });
  const token = pick(answer, 'Token')?.token;
  const userId = userIdOf(answer);
  if (!token || userId === null) throw new BankError('session', 'bunq gaf geen sessie of gebruiker terug.');
  return { token, userId };
}

const ACCOUNT_KINDS = ['MonetaryAccountBank', 'MonetaryAccountSavings', 'MonetaryAccountJoint', 'MonetaryAccountExternal', 'MonetaryAccountLight', 'MonetaryAccountInvestment'];

/** The accounts of the user. The IBAN is not kept, only its last four digits to tell accounts apart. */
export function readAccounts(answer) {
  const accounts = [];
  for (const item of answer?.Response ?? []) {
    const kind = ACCOUNT_KINDS.find((name) => item?.[name]);
    const account = kind && item[kind];
    if (!account || !Number.isInteger(account.id)) continue;
    const iban = (account.alias ?? []).find((alias) => alias?.type === 'IBAN')?.value ?? '';
    accounts.push({
      id: account.id,
      description: String(account.description ?? '').slice(0, 60) || 'Rekening',
      currency: String(account.currency ?? ''),
      status: String(account.status ?? ''),
      last4: String(iban).slice(-4),
    });
  }
  return accounts;
}

async function listAccounts(link, session) {
  const answer = await call(link, 'accounts', { method: 'GET', path: `/v1/user/${session.userId}/monetary-account`, token: session.token });
  return readAccounts(answer).filter((account) => account.status === 'ACTIVE' || account.status === '');
}

/**
 * First-time setup: checks the Worker, registers a new key pair and the device with bunq and lists the accounts.
 * The device is allowed from every IP address, because the Worker has no fixed address.
 * @returns {Promise<{credentials: {proxy: string, apiKey: string, privateKey: string, installationToken: string}, accounts: object[]}>}
 */
export async function connect({ proxy, apiKey, fetchImpl, subtle }) {
  const link = { proxy, fetchImpl, subtle };
  const key = String(apiKey ?? '').trim();
  if (key === '') throw new BankError('device', 'vul je API-sleutel in.');

  let health;
  try {
    const response = await (fetchImpl ?? globalThis.fetch.bind(globalThis))(`${proxy}/`);
    health = await response.json();
  } catch {
    throw new BankError('worker', 'geen verbinding. Controleer het adres van de Worker. Als dat klopt, laat deze pagina misschien geen verbindingen naar buiten toe.');
  }
  if (health?.service !== 'lumika-bunq-proxy') throw new BankError('worker', 'dit adres is niet de Lumika-Worker.');

  const pair = await generateKeyPair(subtle);
  const installation = await call(link, 'installation', { method: 'POST', path: '/v1/installation', body: { client_public_key: pair.publicKey } });
  const installationToken = pick(installation, 'Token')?.token;
  if (!installationToken) throw new BankError('installation', 'bunq gaf geen token terug.');

  await call(link, 'device', {
    method: 'POST', path: '/v1/device-server', token: installationToken, privateKey: pair.privateKey,
    body: { description: 'Lumika', secret: key, permitted_ips: ['*'] },
  });

  const credentials = { proxy, apiKey: key, privateKey: pair.privateKey, installationToken };
  const session = await openSession(link, credentials);
  const accounts = await listAccounts(link, session);
  return { credentials, accounts, environment: health.environment };
}

/** The accounts again, with the stored credentials (for the refresh button). */
export async function refreshAccounts(credentials, { fetchImpl, subtle } = {}) {
  const link = { proxy: credentials.proxy, fetchImpl, subtle };
  return listAccounts(link, await openSession(link, credentials));
}

// --- payments ---------------------------------------------------------------------------------

const AMSTERDAM_DAY = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Amsterdam', year: 'numeric', month: '2-digit', day: '2-digit' });

/**
 * The day in the Netherlands of a bunq timestamp such as "2026-11-15 23:30:00.123456". bunq documents its
 * times as UTC (https://beta.doc.bunq.com/basics/api-conventions), so late evening payments belong to the next day.
 * @returns {string} an ISO date, or '' when the timestamp is not in the expected shape
 */
export function amsterdamDay(created) {
  const match = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})/.exec(String(created ?? ''));
  if (!match) return '';
  const moment = new Date(Date.UTC(+match[1], +match[2] - 1, +match[3], +match[4], +match[5], +match[6]));
  // Date.UTC rolls an impossible date (month 13, day 45) over to a real one, so check that nothing rolled.
  const same = moment.getUTCFullYear() === +match[1] && moment.getUTCMonth() === +match[2] - 1 && moment.getUTCDate() === +match[3]
    && moment.getUTCHours() === +match[4] && moment.getUTCMinutes() === +match[5] && moment.getUTCSeconds() === +match[6];
  return same ? AMSTERDAM_DAY.format(moment) : '';
}

/**
 * One bunq payment as a bank line. Anything that is not clear is refused, never guessed.
 * The counterparty's IBAN is masked at once, like in the CSV import.
 * @returns {{line: {key: string, date: string, amount: number, name: string, desc: string}} | {issue: string}}
 */
export function paymentToLine(payment) {
  const id = payment?.id;
  if (!Number.isSafeInteger(id)) return { issue: 'Een transactie zonder nummer is overgeslagen.' };
  const label = `Transactie ${id}`;
  if (payment.amount?.currency !== 'EUR') return { issue: `${label} is niet in euro's (${String(payment.amount?.currency ?? '?')}) en is overgeslagen.` };
  const amount = parseExportAmount(payment.amount?.value);
  if (Number.isNaN(amount) || amount === 0) return { issue: `${label}: het bedrag is niet te lezen en is overgeslagen.` };
  const date = amsterdamDay(payment.created);
  if (date === '') return { issue: `${label}: de datum is niet te lezen en is overgeslagen.` };
  const clean = (text) => maskIban(text).replace(/\s+/g, ' ').trim();
  const rawName = clean(payment.counterparty_alias?.display_name);
  return { line: { key: `bunq:${id}`, date, amount, name: rawName === '[IBAN]' ? '' : rawName, desc: clean(payment.description) } };
}

const olderIdOf = (answer) => {
  const url = answer?.Pagination?.older_url;
  if (!url) return null;
  const value = new URLSearchParams(String(url).split('?')[1] ?? '').get('older_id');
  return /^\d+$/.test(value ?? '') ? value : null;
};

/**
 * All payments of one account from `since` (ISO date) until now, newest page first.
 * @returns {Promise<{lines: object[], issues: string[], newestCreated: string, pages: number}>}
 *   `newestCreated` is the raw timestamp of the newest payment, shown so the person can check the time zone.
 */
export async function fetchPayments(credentials, accountId, since, { fetchImpl, subtle } = {}) {
  if (!Number.isSafeInteger(accountId)) throw new BankError('payments', 'kies eerst een rekening.');
  const link = { proxy: credentials.proxy, fetchImpl, subtle };
  const session = await openSession(link, credentials);
  const lines = [];
  const issues = [];
  const seen = new Set();
  let newestCreated = '';
  let olderId = null;
  let pages = 0;

  while (pages < MAX_PAGES) {
    const query = `?count=200${olderId ? `&older_id=${olderId}` : ''}`;
    const answer = await call(link, 'payments', { method: 'GET', path: `/v1/user/${session.userId}/monetary-account/${accountId}/payment`, token: session.token, query });
    pages++;
    const payments = (answer.Response ?? []).map((item) => item?.Payment).filter(Boolean);
    let reachedStart = false;
    for (const payment of payments) {
      if (!newestCreated && payment.created) newestCreated = String(payment.created);
      const day = amsterdamDay(payment.created);
      if (day !== '' && day < since) {
        reachedStart = true;
        continue;
      }
      const result = paymentToLine(payment);
      if (result.issue) issues.push(result.issue);
      else if (!seen.has(result.line.key)) {
        seen.add(result.line.key);
        lines.push(result.line);
      }
    }
    const next = olderIdOf(answer);
    if (reachedStart || next === null || next === olderId || payments.length === 0) break;
    olderId = next;
  }
  if (pages >= MAX_PAGES) issues.push('Er waren erg veel transacties. Kies een kortere periode om zeker alles te zien.');
  return { lines, issues, newestCreated, pages };
}
