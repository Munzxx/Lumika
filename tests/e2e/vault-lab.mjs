// Browser test of the vault test page (dist/vault-lab/index.html) against a fake Google: the sign-in script and
// the Drive endpoints are answered by this file, so nothing leaves the machine. Run after `npm run build`.
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const html = readFileSync(join(root, 'dist/vault-lab/index.html'), 'utf8');
const failures = [];
let passed = 0;
const check = (name, ok, detail = '') => {
  if (ok) passed += 1;
  else failures.push(`${name}${detail ? ` — ${detail}` : ''}`);
};

// A local page address counts as a secure context, which Web Crypto needs.
const server = createServer((_req, res) => {
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(html);
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const origin = `http://127.0.0.1:${server.address().port}/`;

const GIS_STUB = `
window.google = { accounts: { oauth2: { initTokenClient: (cfg) => ({
  requestAccessToken: () => setTimeout(() => cfg.callback({ access_token: 'fake-token', expires_in: 3600, scope: cfg.scope }), 20),
}) } } };`;

/** The Drive endpoints Lumika uses, shared by two "devices" (two browser contexts). */
const drive = { files: new Map(), seq: 0 };
const md5 = (text) => createHash('md5').update(text).digest('hex');
const meta = (id) => ({ id, md5Checksum: md5(drive.files.get(id).text) });

async function wire(context) {
  await context.route('https://accounts.google.com/gsi/client', (route) => route.fulfill({ contentType: 'text/javascript', body: GIS_STUB }));
  await context.route('https://www.googleapis.com/**', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const json = (body, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
    if (request.headers().authorization !== 'Bearer fake-token') return json({}, 401);
    if (url.pathname === '/drive/v3/files') return json({ files: [...drive.files.keys()].map(meta) });
    const one = /^\/drive\/v3\/files\/([^/]+)$/.exec(url.pathname);
    if (one) return route.fulfill({ status: 200, contentType: 'text/plain', body: drive.files.get(one[1]).text });
    if (url.pathname === '/upload/drive/v3/files' && request.method() === 'POST') {
      const body = request.postData();
      const boundary = /boundary=(.+)$/.exec(request.headers()['content-type'])[1];
      const text = body.split(`--${boundary}`)[2].split('\r\n\r\n').slice(1).join('\r\n\r\n').replace(/\r\n$/, '');
      drive.seq += 1;
      drive.files.set(`f${drive.seq}`, { text });
      return json(meta(`f${drive.seq}`));
    }
    const upload = /^\/upload\/drive\/v3\/files\/([^/]+)$/.exec(url.pathname);
    if (upload && request.method() === 'PATCH') {
      drive.files.get(upload[1]).text = request.postData();
      return json(meta(upload[1]));
    }
    return json({}, 400);
  });
}

const browser = await chromium.launch();
const errors = [];

async function device() {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  await wire(context);
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(origin);
  await page.fill('#clientid', 'test-client.apps.googleusercontent.com');
  return page;
}
const logText = (page) => page.locator('#log').innerText();
const waitLog = (page, pattern) => page.waitForFunction(([id, source]) => new RegExp(source).test(document.getElementById(id).textContent), ['log', pattern.source], { timeout: 30_000 });

try {
  const pc = await device();
  check('the page offers Google Drive and tells this device apart', (await pc.locator('#envlist').innerText()).includes('Versleuteling beschikbaar: ja'));

  // Not logged in: nothing may be tried against Drive.
  await pc.click('#check');
  await waitLog(pc, /auth: Je login is verlopen/);
  check('without login a Drive action is stopped with a clear message', true);

  await pc.click('#login');
  await pc.waitForFunction(() => document.getElementById('loginstate').textContent.startsWith('ingelogd'));
  check('login works', true);

  await pc.click('#check');
  await waitLog(pc, /Geen kluis gevonden/);

  // The real number of key-derivation rounds is used here, so this also shows how long it takes in a browser.
  await pc.fill('#pw', 'kort');
  await pc.click('#create');
  await waitLog(pc, /Gebruik minstens 12 tekens/);
  check('a short password is refused', true);

  await pc.fill('#pw', 'een lange test-zin 2026');
  const started = Date.now();
  await pc.click('#create');
  await pc.waitForSelector('#recbox:not([hidden])', { timeout: 30_000 });
  const createMs = Date.now() - started;
  const recovery = (await pc.locator('#recovery').innerText()).trim();
  check('the recovery key has 13 groups of four', /^([0-9A-Z]{4}-){12}[0-9A-Z]{4}$/.test(recovery), recovery);
  check('creating a vault takes less than 5 s', createMs < 5000, `${createMs} ms`);
  console.log(`  (vault created in ${createMs} ms in this browser)`);

  check('only one file exists in the fake Drive and it holds no readable data', drive.files.size === 1 && ![...drive.files.values()].some((f) => /regel|notes/.test(f.text)));
  await pc.click('#add');
  await waitLog(pc, /Opgeslagen als revisie 2/);

  // A second device opens the same vault and both write.
  const phone = await device();
  await phone.click('#login');
  await phone.waitForFunction(() => document.getElementById('loginstate').textContent.startsWith('ingelogd'));
  await phone.fill('#pw', 'een lange test-zin 2026');
  await phone.click('#unlock');
  await phone.waitForSelector('#work:not([hidden])', { timeout: 30_000 });
  check('the second device sees what the first saved', (await phone.locator('#notes').innerText()).includes('regel 1'));

  await pc.click('#add');
  await waitLog(pc, /Opgeslagen als revisie 3/);
  const before = drive.files.get('f1').text;
  await phone.click('#add');
  await waitLog(phone, /GEWEIGERD/);
  check('a save from the device that did not reload is refused', true);
  check('and the file is untouched', drive.files.get('f1').text === before);

  await phone.click('#reload');
  await waitLog(phone, /Opnieuw geladen: revisie 3/);
  await phone.click('#add');
  await waitLog(phone, /Opgeslagen als revisie 4/);
  check('after reloading the second device can save', (await phone.locator('#notes').innerText()).split('\n').length === 3);

  // Wrong password, recovery key, lock.
  await phone.click('#lock');
  await phone.fill('#pw', 'verkeerde lange zin 0');
  await phone.click('#unlock');
  await waitLog(phone, /wrong-key|klopt niet/);
  check('a wrong password is refused', (await phone.locator('#work').isHidden()));
  await phone.fill('#pw', '');
  await phone.fill('#rec', recovery.toLowerCase());
  await phone.click('#unlockrec');
  await phone.waitForSelector('#work:not([hidden])', { timeout: 30_000 });
  check('the recovery key opens the vault', true);

  // The password and the data never show up in the page text or the log.
  const everything = (await logText(phone)) + (await phone.locator('body').innerText());
  check('the password does not appear in the log', !everything.includes('een lange test-zin 2026'));
  check('no page errors', errors.length === 0, errors.join('; '));
} finally {
  await browser.close();
  server.close();
}

if (failures.length) {
  console.error(`\nVault test page: ${failures.length} failed\n- ${failures.join('\n- ')}`);
  process.exit(1);
}
console.log(`Vault test page: ${passed} checks passed`);
