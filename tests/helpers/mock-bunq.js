// A made-up bunq server for tests. It checks what the real one checks: the key registered at
// installation must have signed the body of device-server and session-server calls.
// Only invented data: names, descriptions and numbers are not real.

import { webcrypto } from 'node:crypto';

const subtle = webcrypto.subtle;

async function verify(publicPem, body, signature) {
  const der = Uint8Array.from(atob(publicPem.replace(/-----[A-Z ]+-----|\s/g, '')), (c) => c.charCodeAt(0));
  const key = await subtle.importKey('spki', der, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
  const raw = Uint8Array.from(atob(signature), (c) => c.charCodeAt(0));
  return subtle.verify('RSASSA-PKCS1-v1_5', key, raw, new TextEncoder().encode(body));
}

const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const failure = (status, description) => json(status, { Error: [{ error_description: description, error_description_translated: description }] });

/**
 * @param {{apiKey: string, payments: object[], accounts?: object[], userKind?: 'person'|'apikey'}} options
 * `payments` are bunq Payment objects; they are served newest (highest id) first.
 */
export function mockBunq({ apiKey, payments, accounts, userKind = 'person' }) {
  const installs = new Map(); // token -> public key
  const devices = new Set();
  const sessions = new Set();
  const log = [];
  const sorted = [...payments].sort((a, b) => b.id - a.id);
  const accountList = accounts ?? [{ MonetaryAccountBank: { id: 1001, status: 'ACTIVE', description: 'Zakelijk', currency: 'EUR', alias: [{ type: 'IBAN', value: 'NL00TEST0123456789', name: 'Test BV' }] } }];

  async function handle(request) {
    const url = new URL(request.url);
    const path = url.pathname;
    const body = request.method === 'POST' ? await request.text() : '';
    const token = request.headers.get('X-Bunq-Client-Authentication');
    log.push(`${request.method} ${path}${url.search}`);

    if (request.method === 'POST' && path === '/v1/installation') {
      const { client_public_key: pem } = JSON.parse(body);
      const t = `install-${installs.size + 1}`;
      installs.set(t, pem);
      return json(200, { Response: [{ Id: { id: 1 } }, { Token: { id: 2, token: t } }, { ServerPublicKey: { server_public_key: 'server-key' } }] });
    }
    if (request.method === 'POST' && (path === '/v1/device-server' || path === '/v1/session-server')) {
      const pem = installs.get(token);
      if (!pem) return failure(401, 'Authentication token not found');
      if (!(await verify(pem, body, request.headers.get('X-Bunq-Client-Signature') ?? 'AAAA').catch(() => false))) return failure(400, 'Invalid request signature');
      const data = JSON.parse(body);
      if (data.secret !== apiKey) return failure(400, 'Invalid API key');
      if (path === '/v1/device-server') {
        devices.add(token);
        return json(200, { Response: [{ Id: { id: 3 } }] });
      }
      if (!devices.has(token)) return failure(400, 'Device not registered');
      const s = `session-${sessions.size + 1}`;
      sessions.add(s);
      const user = userKind === 'apikey' ? { UserApiKey: { id: 55, requested_by_user: { UserCompany: { id: 777 } } } } : { UserPerson: { id: 777 } };
      return json(200, { Response: [{ Id: { id: 4 } }, { Token: { id: 5, token: s } }, user] });
    }
    if (!sessions.has(token)) return failure(401, 'Authentication token not found');
    if (request.method === 'GET' && path === '/v1/user/777/monetary-account') return json(200, { Response: accountList });
    const match = /^\/v1\/user\/777\/monetary-account\/(\d+)\/payment$/.exec(path);
    if (request.method === 'GET' && match) {
      const count = Math.min(Number(url.searchParams.get('count') ?? 10), 200);
      const older = url.searchParams.get('older_id');
      const pool = older ? sorted.filter((p) => p.id < Number(older)) : sorted;
      const page = pool.slice(0, count);
      const more = pool.length > page.length;
      return json(200, {
        Response: page.map((p) => ({ Payment: p })),
        Pagination: { older_url: more ? `/v1/user/777/monetary-account/${match[1]}/payment?count=${count}&older_id=${page.at(-1).id}` : null, newer_url: null, future_url: null },
      });
    }
    return failure(404, 'Not found');
  }

  return { handle, log, sessions };
}

export const payment = (id, created, value, name, description, currency = 'EUR') => ({
  id, created, updated: created, monetary_account_id: 1001, amount: { currency, value }, description, type: 'BUNQ', sub_type: 'PAYMENT',
  counterparty_alias: { iban: 'NL00TEST9999999999', display_name: name, country: 'NL' },
});
