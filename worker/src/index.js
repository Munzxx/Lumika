// Lumika bunq proxy: a Cloudflare Worker that forwards a few bunq API calls for the browser.
//
// Why it exists: bunq does not answer calls straight from a web page, and its requests must
// come from a server. The Worker is a thin pass-through. It keeps nothing: no database, no log of
// requests, no secrets of its own. The signing of requests and all bookkeeping logic stay in Lumika,
// in the person's browser. Only the bunq calls below are forwarded, nothing else, and only to bunq.

const BUNQ_HOSTS = {
  production: 'https://api.bunq.com',
  sandbox: 'https://public-api.sandbox.bunq.com',
};

/** The only calls that are forwarded. Everything else is refused. */
export const ROUTES = [
  { method: 'POST', path: /^\/v1\/installation$/ },
  { method: 'POST', path: /^\/v1\/device-server$/ },
  { method: 'POST', path: /^\/v1\/session-server$/ },
  { method: 'GET', path: /^\/v1\/user\/\d{1,15}\/monetary-account$/ },
  { method: 'GET', path: /^\/v1\/user\/\d{1,15}\/monetary-account\/\d{1,15}\/payment$/ },
];

const FORWARDED_HEADERS = [
  'content-type',
  'x-bunq-client-authentication',
  'x-bunq-client-signature',
  'x-bunq-client-request-id',
  'x-bunq-language',
  'x-bunq-region',
  'x-bunq-geolocation',
];
const QUERY_KEYS = new Set(['count', 'older_id', 'newer_id']);
const MAX_BODY_BYTES = 16 * 1024;
const PREFIX = '/bunq';

function corsHeaders(request, env) {
  const allowed = env?.ALLOWED_ORIGIN || '*';
  const origin = request.headers.get('Origin');
  return {
    'Access-Control-Allow-Origin': allowed === '*' ? '*' : allowed,
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': [...FORWARDED_HEADERS, 'cache-control'].join(', '),
    'Access-Control-Max-Age': '86400',
    Vary: origin ? 'Origin' : 'Accept',
  };
}

function reply(request, env, status, body, extra = {}) {
  return new Response(typeof body === 'string' ? body : JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...corsHeaders(request, env), ...extra },
  });
}

const refuse = (request, env, status, message) => reply(request, env, status, { Error: [{ error_description: message, source: 'lumika-worker' }] });

/** @returns {string|null} the query string to forward, or null when it holds anything else than the allowed numbers */
function cleanQuery(searchParams) {
  const parts = [];
  for (const [key, value] of searchParams) {
    if (!QUERY_KEYS.has(key) || !/^\d{1,15}$/.test(value)) return null;
    parts.push(`${key}=${value}`);
  }
  return parts.length ? `?${parts.join('&')}` : '';
}

export default {
  async fetch(request, env = {}, _ctx, fetchImpl = fetch) {
    const url = new URL(request.url);

    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: corsHeaders(request, env) });

    const allowed = env.ALLOWED_ORIGIN || '*';
    if (allowed !== '*' && request.headers.get('Origin') !== allowed) return refuse(request, env, 403, 'Deze pagina mag de Worker niet gebruiken.');

    if (url.pathname === '/' && request.method === 'GET') {
      return reply(request, env, 200, { ok: true, service: 'lumika-bunq-proxy', environment: env.BUNQ_ENV === 'sandbox' ? 'sandbox' : 'production' });
    }

    if (!url.pathname.startsWith(`${PREFIX}/`)) return refuse(request, env, 404, 'Onbekend adres.');
    const path = url.pathname.slice(PREFIX.length);
    const route = ROUTES.find((r) => r.method === request.method && r.path.test(path));
    if (!route) return refuse(request, env, 403, 'Deze bunq-aanroep wordt niet doorgegeven.');

    const query = cleanQuery(url.searchParams);
    if (query === null) return refuse(request, env, 400, 'Deze zoekopdracht wordt niet doorgegeven.');

    let body;
    if (request.method === 'POST') {
      body = await request.text();
      if (new TextEncoder().encode(body).length > MAX_BODY_BYTES) return refuse(request, env, 413, 'Het verzoek is te groot.');
    }

    const headers = new Headers({ 'Cache-Control': 'no-cache', 'User-Agent': 'Lumika/4.0' });
    for (const name of FORWARDED_HEADERS) {
      const value = request.headers.get(name);
      if (value) headers.set(name, value);
    }

    const host = BUNQ_HOSTS[env.BUNQ_ENV === 'sandbox' ? 'sandbox' : 'production'];
    let upstream;
    try {
      upstream = await fetchImpl(`${host}${path}${query}`, { method: request.method, headers, body });
    } catch {
      return refuse(request, env, 502, 'bunq is niet bereikbaar.');
    }
    // Only the status and the JSON body go back: no cookies, no other headers of bunq.
    return reply(request, env, upstream.status, await upstream.text());
  },
};
