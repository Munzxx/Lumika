import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import worker from '../../worker/src/index.js';

const BASE = 'https://w.example.workers.dev';
const recorder = (status = 200, body = '{"Response":[]}') => {
  const seen = [];
  const fetchImpl = async (url, init) => {
    seen.push({ url, init });
    return new Response(body, { status, headers: { 'Set-Cookie': 'a=b', 'Content-Type': 'application/json', 'X-Secret': 'nope' } });
  };
  return { seen, fetchImpl };
};
const run = (path, init = {}, env = {}, fetchImpl) => worker.fetch(new Request(`${BASE}${path}`, init), env, undefined, fetchImpl ?? (async () => new Response('{}')));

describe('Worker', () => {
  it('answers the browser check and the CORS preflight', async () => {
    const health = await run('/');
    assert.deepEqual(await health.json(), { ok: true, service: 'lumika-bunq-proxy', environment: 'production', moneybird: true });
    const preflight = await run('/bunq/v1/session-server', { method: 'OPTIONS', headers: { Origin: 'https://x.example' } });
    assert.equal(preflight.status, 204);
    assert.equal(preflight.headers.get('Access-Control-Allow-Origin'), '*');
    assert.match(preflight.headers.get('Access-Control-Allow-Headers'), /x-bunq-client-signature/);
  });

  it('forwards an allowed call to bunq with only the allowed headers, and returns only status and body', async () => {
    const { seen, fetchImpl } = recorder();
    const response = await run('/bunq/v1/user/777/monetary-account/1001/payment?count=200&older_id=55', {
      headers: { 'X-Bunq-Client-Authentication': 'tok', Cookie: 'session=1', Authorization: 'Bearer secret', 'X-Evil': '1' },
    }, {}, fetchImpl);
    assert.equal(response.status, 200);
    assert.equal(seen[0].url, 'https://api.bunq.com/v1/user/777/monetary-account/1001/payment?count=200&older_id=55');
    const sent = seen[0].init.headers;
    assert.equal(sent.get('x-bunq-client-authentication'), 'tok');
    for (const name of ['cookie', 'authorization', 'x-evil']) assert.equal(sent.get(name), null);
    assert.equal(sent.get('user-agent'), 'Lumika/4.0');
    assert.equal(response.headers.get('Set-Cookie'), null);
    assert.equal(response.headers.get('X-Secret'), null);
    assert.equal(response.headers.get('Cache-Control'), 'no-store');
  });

  it('passes bunq errors through with their status', async () => {
    const { fetchImpl } = recorder(400, '{"Error":[{"error_description":"Invalid API key"}]}');
    const response = await run('/bunq/v1/session-server', { method: 'POST', body: '{"secret":"x"}' }, {}, fetchImpl);
    assert.equal(response.status, 400);
    assert.match(await response.text(), /Invalid API key/);
  });

  it('refuses everything else', async () => {
    const { seen, fetchImpl } = recorder();
    const cases = [
      ['/bunq/v1/payment', { method: 'POST', body: '{}' }], // making payments
      ['/bunq/v1/user/777/monetary-account/1/payment', { method: 'POST', body: '{}' }],
      ['/bunq/v1/user/777/monetary-account', { method: 'DELETE' }],
      ['/bunq/v1/user/777/card', {}],
      ['/bunq/v1/user/abc/monetary-account', {}],
      ['/bunq/v1/user/777/monetary-account/1/payment?url=http://evil', {}],
      ['/bunq/v1/user/777/monetary-account/1/payment?count=1e9', {}],
      ['/bunq/../v1/installation', { method: 'POST', body: '{}' }],
      ['/other', {}],
    ];
    for (const [path, init] of cases) {
      const response = await run(path, init, {}, fetchImpl);
      assert.ok([400, 403, 404].includes(response.status), `${path} gave ${response.status}`);
    }
    assert.equal(seen.length, 0, 'nothing reached bunq');
  });

  it('limits the size of a request', async () => {
    const response = await run('/bunq/v1/session-server', { method: 'POST', body: 'x'.repeat(20000) });
    assert.equal(response.status, 413);
  });

  it('can be limited to one page, and can point at the sandbox', async () => {
    const { seen, fetchImpl } = recorder();
    const env = { ALLOWED_ORIGIN: 'https://mine.example', BUNQ_ENV: 'sandbox' };
    assert.equal((await run('/bunq/v1/user/1/monetary-account', { headers: { Origin: 'https://other.example' } }, env, fetchImpl)).status, 403);
    const ok = await run('/bunq/v1/user/1/monetary-account', { headers: { Origin: 'https://mine.example' } }, env, fetchImpl);
    assert.equal(ok.status, 200);
    assert.equal(ok.headers.get('Access-Control-Allow-Origin'), 'https://mine.example');
    assert.equal(seen[0].url, 'https://public-api.sandbox.bunq.com/v1/user/1/monetary-account');
  });

  it('reports bunq being unreachable', async () => {
    const response = await run('/bunq/v1/user/1/monetary-account', {}, {}, async () => {
      throw new Error('down');
    });
    assert.equal(response.status, 502);
  });
});
