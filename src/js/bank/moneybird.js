// Reads data from a Moneybird administration (contacts, invoices, purchase invoices, receipts and bank
// transactions) so it can be loaded into Lumika.
//
// Everything runs in the person's browser. The personal API token is passed in by the caller for the
// duration of one run and is never stored, logged or put in an error message. Read-only: only GET calls.
//
// Moneybird documentation used: https://developer.moneybird.com/authentication (Bearer token),
// https://developer.moneybird.com/introduction (base URL, pagination with page/per_page up to 100,
// rate limit of 150 requests per 5 minutes) and the pages of the resources read below.
//
// Whether a browser may call moneybird.com directly (CORS) is not documented. When the browser refuses, the
// same calls can go through a small relay of the person's own that forwards only these GET calls: a Cloudflare Worker
// (worker/src/index.js) or a Google Apps Script (worker/apps-script/Code.gs). Both keep nothing.

import { addDays } from '../core/dates.js';
import { cleanProxyUrl } from './bunq.js';

export { cleanProxyUrl };

const SCRIPT_PATH = /^\/(?:a\/macros\/[A-Za-z0-9.-]{1,100}\/|macros\/)s\/[A-Za-z0-9_-]{10,200}\/exec$/;

/** True for the address of a Google Apps Script web app. */
export const isScriptUrl = (address) => /^https:\/\/script\.google\.com\//.test(String(address ?? ''));

/**
 * The address of the person's relay: either a Worker (only the address, no path) or a Google Apps Script web app
 * (the address that ends in /exec).
 * @returns {{url: string, kind: 'worker'|'script'} | {error: string}}
 */
export function cleanRelayUrl(input) {
  const text = String(input ?? '').trim();
  let url;
  try {
    url = new URL(text);
  } catch {
    return { error: 'Dit is geen geldig adres. Het begint met https://' };
  }
  if (url.hostname !== 'script.google.com') {
    const clean = cleanProxyUrl(text);
    return clean.error ? clean : { url: clean.url, kind: 'worker' };
  }
  const path = url.pathname.replace(/\/+$/, '');
  if (url.protocol !== 'https:' || url.search || url.hash || !SCRIPT_PATH.test(path)) {
    return { error: 'Dit is niet het adres van een Google-script. Gebruik het adres van de web-app dat eindigt op /exec (niet /dev).' };
  }
  return { url: `${url.origin}${path}`, kind: 'script' };
}

export const MONEYBIRD_HOST = 'https://moneybird.com';
export const PER_PAGE = 100;
const MAX_PAGES = 200; // 20,000 documents of one kind is far more than a small business has
const WINDOW_MS = 5 * 60 * 1000;
const WINDOW_LIMIT = 140; // Moneybird allows 150 per 5 minutes; keep some room for other programs on the same address

/** An error with a text a person can read. Never contains the token. */
export class MoneybirdError extends Error {
  constructor(kind, message, status = 0) {
    super(message);
    this.name = 'MoneybirdError';
    this.kind = kind; // 'network' | 'auth' | 'scope' | 'rate' | 'server' | 'request' | 'data'
    this.status = status;
  }
}

const compact = (iso) => iso.replaceAll('-', '');

/** A short text out of an error body, without anything long or unknown. */
function describeBody(text) {
  try {
    const body = JSON.parse(text);
    const message = body?.error ?? body?.Error?.[0]?.error_description ?? body?.message;
    if (typeof message === 'string' && message) return message.replace(/\s+/g, ' ').slice(0, 160);
  } catch {
    // not JSON
  }
  return '';
}

/**
 * A client for one run.
 * @param {{token: string, proxy?: string, fetchImpl?: typeof fetch, sleep?: (ms: number) => Promise<void>, now?: () => number, onWait?: (seconds: number) => void}} options
 */
export function createClient({ token, proxy = '', fetchImpl, sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)), now = () => Date.now(), onWait = () => {} }) {
  const secret = String(token ?? '').trim();
  if (secret === '') throw new MoneybirdError('auth', 'Vul je Moneybird-token in.');
  if (/[^\x21-\x7e]/.test(secret)) throw new MoneybirdError('auth', 'Het token bevat tekens die er niet in horen. Kopieer het opnieuw, zonder spaties of regeleinden.');
  const script = isScriptUrl(proxy);
  const base = script ? '' : proxy ? `${proxy}/moneybird` : MONEYBIRD_HOST;
  const doFetch = fetchImpl ?? globalThis.fetch.bind(globalThis);
  const sent = [];
  let requests = 0;

  async function pace() {
    for (;;) {
      const t = now();
      while (sent.length && t - sent[0] >= WINDOW_MS) sent.shift();
      if (sent.length < WINDOW_LIMIT) break;
      const seconds = Math.ceil((WINDOW_MS - (t - sent[0])) / 1000) + 1;
      onWait(seconds);
      await sleep(seconds * 1000);
    }
    sent.push(now());
  }

  /** One call to Moneybird, straight or through the relay. Gives the status, the text of the answer and Retry-After. */
  async function send(path, query) {
    const search = new URLSearchParams(query).toString();
    if (script) {
      // A "simple" request (text/plain, no custom headers) so the browser needs no preflight, which Apps Script cannot answer.
      // The token travels in the body, never in the address.
      let response;
      try {
        response = await doFetch(proxy, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, credentials: 'omit', body: JSON.stringify({ path: `/api/v2${path}.json`, query, token: secret }) });
      } catch {
        throw new MoneybirdError('network', 'Geen verbinding met je Google-script. Controleer het adres, en of het script is uitgerold voor "Iedereen" (zie worker/README.md).');
      }
      const raw = await response.text();
      let envelope = null;
      try {
        envelope = JSON.parse(raw);
      } catch {
        // an HTML page of Google, for example the sign-in page
      }
      if (!response.ok || !envelope || !Number.isInteger(envelope.status) || typeof envelope.body !== 'string') {
        throw new MoneybirdError('network', 'Je Google-script gaf geen bruikbaar antwoord. Controleer of het is uitgerold voor "Iedereen" en of je de nieuwste code hebt geplakt (zie worker/README.md).');
      }
      return { status: envelope.status, ok: envelope.status >= 200 && envelope.status < 300, text: envelope.body, retryAfter: Number(envelope.retryAfter) };
    }
    const url = `${base}/api/v2${path}.json${search ? `?${search}` : ''}`;
    let response;
    try {
      response = await doFetch(url, { method: 'GET', headers: { Authorization: `Bearer ${secret}`, Accept: 'application/json' } });
    } catch {
      throw new MoneybirdError('network', proxy
        ? 'Geen verbinding met je Worker. Controleer het adres.'
        : 'Je browser kreeg geen antwoord van Moneybird. Dat kan aan je verbinding liggen, of Moneybird laat deze pagina niet rechtstreeks toe. Vul in dat laatste geval het adres van je eigen doorgeefadres in: een Google-script of een Worker (zie worker/README.md).');
    }
    return { status: response.status, ok: response.ok, text: await response.text(), retryAfter: Number(response.headers?.get?.('Retry-After')) };
  }

  /** One GET call. `path` starts with a slash and has no ".json"; `query` is an object of strings. */
  async function get(path, query = {}) {
    let attempt = 0;
    for (;;) {
      await pace();
      requests += 1;
      const response = await send(path, query);
      const { status, text } = response;
      if (response.ok) {
        try {
          return JSON.parse(text);
        } catch {
          throw new MoneybirdError('data', 'Het antwoord van Moneybird is niet te lezen.', status);
        }
      }
      const detail = describeBody(text);
      if (status === 401) throw new MoneybirdError('auth', 'Moneybird accepteert dit token niet. Het is onjuist, ingetrokken of verlopen.', 401);
      if (status === 403) throw new MoneybirdError('scope', `Dit token mag dit onderdeel niet lezen. Maak in Moneybird een token met de rechten voor verkoopfacturen, documenten, bank en instellingen.${detail ? ` (${detail})` : ''}`, 403);
      if (status === 429 && attempt < 3) {
        attempt += 1;
        const header = response.retryAfter;
        const seconds = Number.isFinite(header) && header > 0 ? Math.min(header, 300) : 60;
        onWait(seconds);
        await sleep(seconds * 1000);
        continue;
      }
      if (status === 429) throw new MoneybirdError('rate', 'Moneybird vraagt om even te wachten (te veel aanvragen). Probeer het over een paar minuten opnieuw.', 429);
      if (status >= 500 && attempt < 2) {
        attempt += 1;
        await sleep(2000 * attempt);
        continue;
      }
      if (status >= 500) throw new MoneybirdError('server', `Moneybird heeft een storing (code ${status}). Probeer het later opnieuw.`, status);
      throw new MoneybirdError('request', `Moneybird weigerde de aanvraag (code ${status})${detail ? `: ${detail}` : ''}.`, status);
    }
  }

  return { get, requests: () => requests, usesProxy: Boolean(proxy) };
}

/** Every page of a list (page=1, 2, ... until a page is not full). */
export async function getAllPages(client, path, query = {}, { onPage } = {}) {
  const rows = [];
  for (let page = 1; page <= MAX_PAGES; page += 1) {
    const answer = await client.get(path, { ...query, page: String(page), per_page: String(PER_PAGE) });
    if (!Array.isArray(answer)) throw new MoneybirdError('data', 'Moneybird gaf een onverwacht antwoord.');
    rows.push(...answer);
    onPage?.(rows.length);
    if (answer.length < PER_PAGE) return rows;
  }
  throw new MoneybirdError('data', 'Er zijn erg veel gegevens. Kies een kortere periode.');
}

// --- what to read -----------------------------------------------------------------------------

/** The administrations the token can read: id and name only. */
export async function listAdministrations(client) {
  const answer = await client.get('/administrations');
  if (!Array.isArray(answer)) throw new MoneybirdError('data', 'Moneybird gaf een onverwacht antwoord.');
  return answer
    .filter((a) => a && a.id !== undefined)
    .map((a) => ({ id: String(a.id), name: String(a.name ?? 'Administratie').slice(0, 80), currency: String(a.currency ?? ''), country: String(a.country ?? '') }));
}

/** The financial accounts (bank, credit card, ...) of an administration. Account numbers are cut to their last four digits. */
export async function listFinancialAccounts(client, administrationId) {
  const rows = await getAllPages(client, `/${administrationId}/financial_accounts`);
  return rows
    .filter((a) => a && a.id !== undefined && a.active !== false)
    .map((a) => ({ id: String(a.id), name: String(a.name ?? 'Rekening').slice(0, 60), type: String(a.type ?? ''), currency: String(a.currency ?? ''), last4: String(a.identifier ?? '').replace(/\s+/g, '').slice(-4) }));
}

/** The range "from..until" Moneybird wants for a period filter, as two ISO dates in. */
export const periodFilter = (from, until) => `period:${compact(from)}..${compact(until)}`;

/** Splits an inclusive range of days in two. Returns null for a single day. */
function halves(from, until) {
  if (from >= until) return null;
  const days = Math.round((Date.parse(until) - Date.parse(from)) / 86_400_000);
  const middle = addDays(from, Math.floor(days / 2));
  return [[from, middle], [addDays(middle, 1), until]];
}

/**
 * Bank transactions of a period. Moneybird does not page this list, so a month is asked at a time and a range
 * that comes back full (or refused as too large) is split in two until a single day is left.
 * @returns {Promise<{rows: object[], issues: string[]}>}
 */
export async function fetchMutations(client, administrationId, since, until, { onProgress } = {}) {
  const rows = new Map();
  const issues = [];
  const months = [];
  for (let from = since; from <= until;) {
    const next = `${from.slice(0, 7)}-01`;
    const date = new Date(`${next}T00:00:00Z`);
    date.setUTCMonth(date.getUTCMonth() + 1);
    const first = date.toISOString().slice(0, 10);
    const end = addDays(first, -1);
    months.push([from, end < until ? end : until]);
    from = first;
  }
  async function range(from, to) {
    let answer;
    try {
      answer = await client.get(`/${administrationId}/financial_mutations`, { filter: periodFilter(from, to) });
    } catch (error) {
      const split = error instanceof MoneybirdError && error.kind === 'request' ? halves(from, to) : null;
      if (!split) throw error;
      for (const [a, b] of split) await range(a, b);
      return;
    }
    if (!Array.isArray(answer)) throw new MoneybirdError('data', 'Moneybird gaf een onverwacht antwoord.');
    if (answer.length >= PER_PAGE) {
      const split = halves(from, to);
      if (split) {
        for (const [a, b] of split) await range(a, b);
        return;
      }
      issues.push(`Op ${from} zijn er ${PER_PAGE} of meer banktransacties; mogelijk ontbreken er enkele.`);
    }
    for (const row of answer) if (row && row.id !== undefined) rows.set(String(row.id), row);
    onProgress?.(rows.size);
  }
  for (const [from, to] of months) await range(from, to);
  return { rows: [...rows.values()], issues };
}

/** The last day Moneybird accepts for a period that starts at `since` (a period may be at most 10 years). */
export function periodEnd(since, today) {
  const limit = addDays(`${Number(since.slice(0, 4)) + 10}${since.slice(4)}`, -1);
  const wanted = `${Number(today.slice(0, 4)) + 1}-12-31`;
  return wanted < limit ? wanted : limit;
}

/**
 * Reads everything the person chose. Returns the raw answers; turning them into Lumika's booking is in domain/moneybird/.
 * @param {{administrationId: string, since: string, today: string, accountIds: string[], parts: {contacts: boolean, sales: boolean, purchases: boolean, bank: boolean}, onStep?: (text: string) => void}} options
 */
export async function fetchAdministration(client, { administrationId, since, today, accountIds, parts, onStep = () => {} }) {
  const id = administrationId;
  const until = periodEnd(since, today);
  const period = { filter: periodFilter(since, until) };
  const raw = { taxRates: [], contacts: [], sales: [], purchases: [], receipts: [], mutations: [], issues: [] };
  onStep('btw-tarieven');
  raw.taxRates = await getAllPages(client, `/${id}/tax_rates`);
  if (parts.sales) {
    onStep('verkoopfacturen');
    raw.sales = await getAllPages(client, `/${id}/sales_invoices`, period, { onPage: (n) => onStep(`verkoopfacturen (${n})`) });
  }
  if (parts.purchases) {
    onStep('inkoopfacturen');
    raw.purchases = await getAllPages(client, `/${id}/documents/purchase_invoices`, period, { onPage: (n) => onStep(`inkoopfacturen (${n})`) });
    onStep('bonnen');
    raw.receipts = await getAllPages(client, `/${id}/documents/receipts`, period, { onPage: (n) => onStep(`bonnen (${n})`) });
  }
  if (parts.contacts) {
    onStep('contacten');
    raw.contacts = await getAllPages(client, `/${id}/contacts`, {}, { onPage: (n) => onStep(`contacten (${n})`) });
  }
  if (parts.bank && accountIds.length) {
    onStep('banktransacties');
    const chosen = new Set(accountIds.map(String));
    const result = await fetchMutations(client, id, since, today, { onProgress: (n) => onStep(`banktransacties (${n})`) });
    raw.mutations = result.rows.filter((m) => chosen.has(String(m.financial_account_id)));
    raw.issues.push(...result.issues);
  }
  return raw;
}
