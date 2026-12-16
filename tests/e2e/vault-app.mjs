// Browser tests of the start screen and the encrypted vault inside the real app (dist/index.html), against a
// fake Google: the sign-in script and the Drive endpoints are answered by this file, so nothing leaves the
// machine. The file on the PC is tested with a mocked file picker backed by the browser's private file system.
// Run after `npm run build`. The other end-to-end tests use browser storage (smoke.mjs).
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { createVault } from '../../src/js/vault/vault.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const html = readFileSync(join(root, 'dist/index.html'), 'utf8');
const failures = [];
let passed = 0;
const check = (name, ok, detail = '') => {
  if (ok) passed += 1;
  else failures.push(`${name}${detail ? ` — ${detail}` : ''}`);
};
const eq = (name, actual, expected) => check(name, actual === expected, `verwacht ${JSON.stringify(expected)}, kreeg ${JSON.stringify(actual)}`);
const flat = (text) => text.replace(/\s+/g, ' ').trim();

// A local address counts as a secure context (Web Crypto needs one) and keeps localStorage reliable.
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

/** The Drive endpoints Lumika uses, shared by every "device" (browser context). */
const drive = { files: new Map(), seq: 0, expired: false, requests: 0 };
const md5 = (text) => createHash('md5').update(text).digest('hex');
const meta = (id) => ({ id, md5Checksum: md5(drive.files.get(id).text) });
const driveFile = () => {
  const [first] = drive.files.values();
  return first ? JSON.parse(first.text) : null;
};

async function wire(context) {
  await context.route('https://accounts.google.com/gsi/client', (route) => route.fulfill({ contentType: 'text/javascript', body: GIS_STUB }));
  await context.route('https://www.googleapis.com/**', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const json = (body, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
    drive.requests += 1;
    if (drive.expired || request.headers().authorization !== 'Bearer fake-token') return json({}, 401);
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

/** A new "device": its own browser storage. `picker` adds a mocked file picker backed by the private file system. */
async function device({ picker = false, viewport = { width: 1280, height: 900 } } = {}) {
  const context = await browser.newContext({ viewport, locale: 'nl-NL', timezoneId: 'Europe/Amsterdam', acceptDownloads: true });
  await wire(context);
  if (picker) {
    await context.addInitScript(() => {
      const handle = async () => (await navigator.storage.getDirectory()).getFileHandle('lumika.vault', { create: true });
      window.showSaveFilePicker = async () => handle();
      window.showOpenFilePicker = async () => [await handle()];
    });
  }
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error' && !/fonts\.g|ERR_|Failed to load resource/.test(m.text())) errors.push(`console: ${m.text()}`);
  });
  await page.goto(origin);
  return { context, page };
}

const PASSWORD = 'een lange test-zin 2026';
const gateVisible = (page) => page.waitForSelector('#gate:not([hidden]) .gate-card', { timeout: 15_000 });
const appVisible = (page) => page.waitForSelector('#app:not([hidden]) #view', { timeout: 30_000 });
const menuVisible = (page) => page.waitForFunction(() => document.getElementById('nav')?.textContent.includes('Dashboard'), null, { timeout: 30_000 });
const gateTitle = async (page) => flat(await page.locator('#gate h1').innerText());
const keys = (page) => page.evaluate(() => Object.keys(localStorage).sort());
const chip = async (page) => (await page.locator('#syncchip').count()) ? flat(await page.locator('#syncchip').innerText()) : '';
const savedChip = (page) => page.waitForFunction(() => document.getElementById('syncchip')?.textContent.trim() === 'Opgeslagen', null, { timeout: 15_000 });
const go = async (page, hash) => {
  await page.evaluate((h) => { location.hash = h; }, hash);
  await page.waitForTimeout(80);
};
const addContact = async (page, name) => {
  await go(page, 'contacten');
  await page.fill('form[data-form=contact] [name=name]', name);
  await page.click('form[data-form=contact] button[type=submit]');
  await page.waitForTimeout(100);
};
const fillSetup = async (page, name) => {
  await page.fill('input[name=name]', name);
  await page.click('form[data-form=welcome] button[type=submit]');
  await menuVisible(page);
};
async function unlock(page, password = PASSWORD) {
  await gateVisible(page);
  await page.fill('form[data-gform=unlock] [name=password]', password);
  await page.click('form[data-gform=unlock] button[type=submit]');
}

try {
  // --- 1. First visit and the example data ------------------------------------------------------
  {
    const { context, page } = await device();
    await gateVisible(page);
    check('eerste bezoek: de app zelf is nog verborgen', await page.locator('#app').isHidden());
    eq('eerste bezoek: de vraag over de opslag', await gateTitle(page), 'Waar bewaar je je boekhouding?');
    const welcome = flat(await page.locator('#gate').innerText());
    check('eerste bezoek: Google Drive en voorbeeldgegevens worden aangeboden', welcome.includes('Google Drive') && welcome.includes('voorbeeldgegevens'));
    check('eerste bezoek: een bestand op de computer wordt niet aangeboden zonder bestandskiezer', !welcome.includes('Nieuw bestand op deze computer') || (await page.evaluate(() => 'showSaveFilePicker' in window)));

    await page.click('[data-g=demo]');
    await menuVisible(page);
    check('voorbeeldgegevens: het dashboard opent', (await page.locator('#nav').innerText()).includes('Dashboard'));
    check('voorbeeldgegevens: er staat een melding dat ze fictief zijn', (await page.locator('#banner').innerText()).includes('voorbeeldgegevens'));
    eq('voorbeeldgegevens: er wordt niets in de browser bewaard', (await keys(page)).join(','), '');
    await go(page, 'contacten');
    await page.waitForTimeout(100);
    eq('voorbeeldgegevens: ook na een wijziging blijft de opslag leeg', (await keys(page)).join(','), '');
    await go(page, 'instellingen/gegevens');
    check('voorbeeldgegevens: instellingen bieden aan een kluis te kiezen', (await page.locator('#view').innerText()).includes('Stoppen en een kluis kiezen'));
    await page.reload();
    await gateVisible(page);
    eq('voorbeeldgegevens: na verversen is het weer het startscherm', await gateTitle(page), 'Waar bewaar je je boekhouding?');
    await context.close();
  }

  // --- 2. A new vault in Google Drive -----------------------------------------------------------
  const pc = await device();
  let recoveryCode;
  {
    const { page } = pc;
    await gateVisible(page);
    await page.click('[data-g=drive]');
    await page.waitForSelector('form[data-gform=create]');
    check('kluis maken: er is nog niets in Drive gezet', drive.files.size === 0);

    await page.fill('form[data-gform=create] [name=password]', 'kort');
    await page.fill('form[data-gform=create] [name=confirm]', 'kort');
    await page.click('form[data-gform=create] button[type=submit]');
    await page.waitForSelector('.gate-error');
    check('kluis maken: een kort wachtwoord wordt geweigerd', (await page.locator('.gate-error').innerText()).includes('minstens 12'));

    await page.fill('form[data-gform=create] [name=password]', PASSWORD);
    await page.fill('form[data-gform=create] [name=confirm]', `${PASSWORD}x`);
    await page.click('form[data-gform=create] button[type=submit]');
    await page.waitForSelector('.gate-error');
    check('kluis maken: twee verschillende wachtwoorden worden geweigerd', (await page.locator('.gate-error').innerText()).includes('niet hetzelfde'));
    check('kluis maken: na die fouten staat er nog niets in Drive', drive.files.size === 0);

    await page.fill('form[data-gform=create] [name=password]', PASSWORD);
    await page.fill('form[data-gform=create] [name=confirm]', PASSWORD);
    await page.click('form[data-gform=create] button[type=submit]');
    await page.waitForSelector('.recovery-code', { timeout: 30_000 });
    recoveryCode = flat(await page.locator('.recovery-code').innerText());
    check('herstelcode: 13 groepen van vier tekens', /^([0-9A-Z]{4}-){12}[0-9A-Z]{4}$/.test(recoveryCode), recoveryCode);
    eq('herstelcode: de kluis staat al in Drive', drive.files.size, 1);

    await page.click('form[data-gform=recovered] button[type=submit]');
    await page.waitForSelector('.gate-error');
    check('herstelcode: doorgaan kan pas na aanvinken', (await page.locator('.gate-error').innerText()).includes('Vink eerst aan'));
    check('herstelcode: het startscherm blijft staan', await page.locator('#app').isHidden());
    await page.check('form[data-gform=recovered] [name=written]');
    await page.click('form[data-gform=recovered] button[type=submit]');
    await appVisible(page);
    check('herstelcode: de herstelcode staat daarna niet meer op het scherm', !(await page.locator('body').innerText()).includes(recoveryCode));
    check('kluis: een nieuwe kluis begint met het welkomstscherm van de app', (await page.locator('#view').innerText()).includes('Bedrijfsnaam') || (await page.locator('#view').innerText()).toLowerCase().includes('bedrijfsnaam'));

    await fillSetup(page, 'Testbedrijf');
    check('kluis: het opslaan-chipje staat in de bovenbalk', (await chip(page)) !== '');
    await savedChip(page);
    check('kluis: na het instellen is de kluis opnieuw opgeslagen (revisie 2 of hoger)', (driveFile()?.rev ?? 0) >= 2, String(driveFile()?.rev));
    const raw = [...drive.files.values()][0].text;
    check('kluis: in Drive staat geen leesbare tekst', !raw.includes('Testbedrijf') && !raw.includes(PASSWORD));
    const stored = await keys(page);
    check('kluis: er staan geen boekhoudgegevens in de browser', !stored.includes('lumika.data') && !stored.includes('lumika.v1'), stored.join(','));
    eq('kluis: de modus is onthouden', await page.evaluate(() => localStorage.getItem('lumika.mode')), 'vault');

    await addContact(pc.page, 'Klant Een');
    await savedChip(page);
    check('kluis: een wijziging komt vanzelf in Drive', (driveFile()?.rev ?? 0) >= 3, String(driveFile()?.rev));
  }

  // --- 3. Locking and unlocking -----------------------------------------------------------------
  {
    const { page } = pc;
    await page.reload();
    await gateVisible(page);
    eq('openen: na verversen vraagt de app om het wachtwoord', await gateTitle(page), 'Kluis openen');
    check('openen: de app zelf blijft verborgen', await page.locator('#app').isHidden());

    await unlock(page, 'verkeerde lange zin 0');
    await page.waitForSelector('.gate-error');
    check('openen: een fout wachtwoord wordt geweigerd', (await page.locator('.gate-error').innerText()).includes('klopt niet'));
    check('openen: na een fout wachtwoord blijft de app verborgen', await page.locator('#app').isHidden());

    await unlock(page);
    await appVisible(page);
    check('openen: met het juiste wachtwoord staat alles er weer', (await page.locator('#topright').innerText()).includes('Testbedrijf'));
    await go(page, 'contacten');
    check('openen: ook de contacten zijn er', (await page.locator('#view').innerText()).includes('Klant Een'));

    // Locking forgets the keys and shows the start screen again.
    await page.click('#topright [data-act=vault-lock]');
    await gateVisible(page);
    eq('vergrendelen: terug bij het wachtwoordscherm', await gateTitle(page), 'Kluis openen');

    // The recovery code opens the vault too, typed in lower case and without dashes.
    await page.click('[data-g=toggle-recovery]');
    await page.fill('form[data-gform=unlock] [name=recovery]', recoveryCode.toLowerCase().replaceAll('-', ''));
    await page.click('form[data-gform=unlock] button[type=submit]');
    await appVisible(page);
    check('herstelcode: opent de kluis', (await page.locator('#topright').innerText()).includes('Testbedrijf'));
  }

  // --- 4. A second device and a conflict ----------------------------------------------------------
  const phone = await device({ viewport: { width: 390, height: 844 } });
  {
    const { page } = phone;
    await gateVisible(page);
    await page.click('[data-g=drive]');
    await page.waitForSelector('form[data-gform=unlock]');
    check('tweede apparaat: de bestaande kluis wordt gevonden', (await page.locator('#gate').innerText()).includes('Er staat al een kluis'));
    eq('tweede apparaat: er is geen tweede bestand gemaakt', drive.files.size, 1);
    await unlock(page);
    await appVisible(page);
    await go(page, 'contacten');
    check('tweede apparaat: ziet wat het eerste bewaarde', (await page.locator('#view').innerText()).includes('Klant Een'));
    check('tweede apparaat: de tabbalk van de telefoon staat er', (await page.locator('#tabbar').count()) > 0);

    await addContact(page, 'Van de telefoon');
    await savedChip(page);
  }
  {
    const { page } = pc;
    const before = [...drive.files.values()][0].text;
    await addContact(page, 'Van de pc');
    await page.waitForSelector('[data-act=sync-reload]', { timeout: 15_000 });
    check('conflict: de pc krijgt een melding dat er elders iets is gewijzigd', (await page.locator('#banner').innerText()).includes('ander apparaat'));
    eq('conflict: het chipje zegt dat het elders is gewijzigd', await chip(page), 'Gewijzigd elders');
    eq('conflict: er is niets overschreven in Drive', [...drive.files.values()][0].text, before);
    check('conflict: de eigen wijziging staat nog in de pagina', (await page.locator('#view').innerText()).includes('Van de pc'));

    const [download] = await Promise.all([page.waitForEvent('download'), page.click('[data-act=sync-backup]')]);
    const backup = readFileSync(await download.path(), 'utf8');
    check('conflict: "Mijn wijzigingen bewaren" geeft een back-up mét die wijziging', backup.includes('Van de pc') && backup.includes('"lumika"'));

    await page.click('[data-act=sync-reload]');
    await page.waitForFunction(() => !document.querySelector('[data-act=sync-reload]'), null, { timeout: 15_000 });
    const text = await page.locator('#view').innerText();
    check('conflict: na laden staat de versie van de telefoon op de pc', text.includes('Van de telefoon') && text.includes('Klant Een'));
    check('conflict: de wijziging die niet was opgeslagen is bewust weg', !text.includes('Van de pc'));
    await addContact(page, 'Van de pc, opnieuw');
    await savedChip(page);
    check('conflict: daarna kan de pc weer gewoon opslaan', true);
  }

  // --- 5. The Google login runs out -----------------------------------------------------------------
  {
    const { page } = phone;
    // The phone is behind now; bring it up to date the normal way first.
    await page.click('[data-act=sync-reload]').catch(() => {});
    drive.expired = true;
    await page.evaluate(() => { location.hash = 'overzicht'; });
    await addContact(pc.page, 'Tijdens verlopen login');
    await pc.page.waitForSelector('[data-act=sync-login]', { timeout: 15_000 });
    check('login verlopen: een melding met een knop om opnieuw in te loggen', (await pc.page.locator('#banner').innerText()).includes('Google-login is verlopen'));
    eq('login verlopen: het chipje zegt dat inloggen nodig is', await chip(pc.page), 'Inloggen nodig');
    check('login verlopen: de wijziging blijft in de pagina staan', (await pc.page.locator('#view').innerText()).includes('Tijdens verlopen login'));
    const requests = drive.requests;
    await pc.page.waitForTimeout(3500);
    check('login verlopen: er wordt niet blijven geprobeerd', drive.requests === requests);
    drive.expired = false;
    await pc.page.click('[data-act=sync-login]');
    await savedChip(pc.page);
    check('login verlopen: na opnieuw inloggen is alles alsnog opgeslagen', (await pc.page.locator('#banner').innerText()).trim() === '');
    await pc.page.reload();
    await unlock(pc.page);
    await appVisible(pc.page);
    await go(pc.page, 'contacten');
    check('login verlopen: de wijziging staat echt in de kluis', (await pc.page.locator('#view').innerText()).includes('Tijdens verlopen login'));
  }

  // --- 6. Password and recovery code in the settings -------------------------------------------------
  {
    const { page } = pc;
    await go(page, 'instellingen/gegevens');
    const NEW_PASSWORD = 'een heel andere lange zin 7';
    await page.fill('#vpw-old', 'fout fout fout fout');
    await page.fill('#vpw-new', NEW_PASSWORD);
    await page.fill('#vpw-new2', NEW_PASSWORD);
    await page.click('[data-act=vault-pw-change]');
    await page.waitForSelector('#toast:not(:empty)');
    check('wachtwoord wijzigen: een fout huidig wachtwoord wordt geweigerd', (await page.locator('#toast').innerText()).includes('klopt niet'));
    await page.fill('#vpw-old', PASSWORD);
    await page.fill('#vpw-new2', 'iets anders helemaal');
    await page.click('[data-act=vault-pw-change]');
    await page.waitForTimeout(150);
    check('wachtwoord wijzigen: twee verschillende nieuwe wachtwoorden worden geweigerd', (await page.locator('#toast').innerText()).includes('niet hetzelfde'));
    await page.fill('#vpw-new2', NEW_PASSWORD);
    await page.click('[data-act=vault-pw-change]');
    await page.waitForFunction(() => document.getElementById('toast')?.textContent.includes('Wachtwoord gewijzigd'), null, { timeout: 30_000 });
    check('wachtwoord wijzigen: gelukt', true);

    await page.fill('#vrc-pw', NEW_PASSWORD);
    await page.click('[data-act=vault-recovery-new]');
    await page.waitForSelector('.recovery-code', { timeout: 30_000 });
    const fresh = flat(await page.locator('.recovery-code').innerText());
    check('nieuwe herstelcode: ziet er goed uit en is een andere dan de oude', /^([0-9A-Z]{4}-){12}[0-9A-Z]{4}$/.test(fresh) && fresh !== recoveryCode);
    await page.click('[data-act=vault-recovery-ok]');
    check('nieuwe herstelcode: verdwijnt na bevestigen', (await page.locator('.recovery-code').count()) === 0);

    const other = await device();
    await other.page.click('[data-g=drive]');
    await other.page.waitForSelector('form[data-gform=unlock]');
    await unlock(other.page);
    await other.page.waitForSelector('.gate-error');
    check('wachtwoord wijzigen: het oude wachtwoord werkt niet meer', (await other.page.locator('.gate-error').innerText()).includes('klopt niet'));
    await other.page.click('[data-g=toggle-recovery]');
    await other.page.fill('form[data-gform=unlock] [name=recovery]', recoveryCode);
    await other.page.click('form[data-gform=unlock] button[type=submit]');
    await other.page.waitForSelector('.gate-error');
    check('nieuwe herstelcode: de oude herstelcode werkt niet meer', (await other.page.locator('.gate-error').innerText()).includes('klopt niet'));
    await other.page.fill('form[data-gform=unlock] [name=recovery]', fresh);
    await other.page.click('form[data-gform=unlock] button[type=submit]');
    await appVisible(other.page);
    check('nieuwe herstelcode: de nieuwe herstelcode opent de kluis', true);
    await other.context.close();
  }
  await pc.context.close();
  await phone.context.close();

  // --- 7. Old browser data moves into a vault ----------------------------------------------------------
  /** A browser that holds unencrypted data the way it was before version 6.0. */
  async function legacyDevice(options) {
    const made = await device(options);
    await made.page.evaluate(() => localStorage.setItem('lumika.mode', 'browser'));
    await made.page.reload();
    await fillSetup(made.page, 'Oud Bedrijf');
    await addContact(made.page, 'Oude klant');
    await made.page.evaluate(() => localStorage.removeItem('lumika.mode'));
    await made.page.reload();
    return made;
  }
  drive.files.clear();
  {
    const { context, page } = await legacyDevice();
    await gateVisible(page);
    eq('overzetten: oude gegevens in de browser leiden tot het overzetscherm', await gateTitle(page), 'Je gegevens veilig bewaren');
    await page.click('[data-g=migrate-drive]');
    await page.waitForSelector('form[data-gform=create]');
    check('overzetten: er wordt uitgelegd dat het om bestaande gegevens gaat', (await gateTitle(page)).includes('bestaande gegevens'));
    await page.fill('form[data-gform=create] [name=password]', PASSWORD);
    await page.fill('form[data-gform=create] [name=confirm]', PASSWORD);
    const [download] = await Promise.all([page.waitForEvent('download'), page.click('form[data-gform=create] button[type=submit]')]);
    const backup = JSON.parse(readFileSync(await download.path(), 'utf8'));
    check('overzetten: eerst komt er een back-upbestand met de oude gegevens', backup.app === 'lumika' && JSON.stringify(backup).includes('Oude klant'));
    await page.waitForSelector('.recovery-code', { timeout: 30_000 });
    check('overzetten: bij het tonen van de herstelcode staan de oude gegevens nog in de browser', (await keys(page)).includes('lumika.data'));
    check('overzetten: de kluis in Drive is gecontroleerd en bevat geen leesbare tekst', drive.files.size === 1 && ![...drive.files.values()][0].text.includes('Oude klant'));
    await page.check('form[data-gform=recovered] [name=written]');
    await page.click('form[data-gform=recovered] button[type=submit]');
    await appVisible(page);
    const after = await keys(page);
    check('overzetten: na "Doorgaan" is de onversleutelde kopie gewist', !after.includes('lumika.data'), after.join(','));
    check('overzetten: de bedrijfsnaam is meeverhuisd', (await page.locator('#topright').innerText()).includes('Oud Bedrijf'));
    await go(page, 'contacten');
    check('overzetten: ook de contacten zijn meeverhuisd', (await page.locator('#view').innerText()).includes('Oude klant'));
    check('overzetten: er is geen melding over een achtergebleven kopie', !(await page.locator('#banner').innerText()).includes('onversleutelde kopie'));
    await context.close();
  }
  {
    const { context, page } = await legacyDevice();
    await gateVisible(page);
    await page.click('[data-g=keep-browser]');
    await appVisible(page);
    eq('voorlopig zo doorgaan: de modus is "browser"', await page.evaluate(() => localStorage.getItem('lumika.mode')), 'browser');
    await go(page, 'contacten');
    check('voorlopig zo doorgaan: de gegevens zijn er nog', (await page.locator('#view').innerText()).includes('Oude klant'));
    await go(page, 'instellingen/gegevens');
    check('voorlopig zo doorgaan: instellingen bieden overzetten aan', (await page.locator('#view').innerText()).includes('Overzetten naar een kluis'));
    await page.click('[data-act=vault-migrate]');
    await gateVisible(page);
    eq('voorlopig zo doorgaan: "Overzetten" brengt je terug bij het overzetscherm', await gateTitle(page), 'Je gegevens veilig bewaren');
    await context.close();
  }
  {
    // A vault already exists in Drive: old data must not be overwritten or lost.
    const { context, page } = await legacyDevice();
    await gateVisible(page);
    await page.click('[data-g=migrate-drive]');
    await page.waitForSelector('form[data-gform=unlock]');
    check('overzetten: bestaat er al een kluis, dan wordt die geopend in plaats van overschreven', (await page.locator('#gate').innerText()).includes('Er staat al een kluis'));
    check('overzetten: de oude gegevens in de browser blijven dan bewaard', (await keys(page)).includes('lumika.data'));
    eq('overzetten: Drive heeft nog steeds één bestand', drive.files.size, 1);
    await context.close();
  }

  // --- 8. A file on this computer --------------------------------------------------------------------------
  {
    const { context, page } = await device({ picker: true });
    await gateVisible(page);
    check('bestand: de keuzes voor een bestand op de computer worden aangeboden', (await page.locator('#gate').innerText()).includes('Nieuw bestand op deze computer'));
    await page.click('[data-g=file-new]');
    await page.waitForSelector('form[data-gform=create]');
    await page.fill('form[data-gform=create] [name=password]', PASSWORD);
    await page.fill('form[data-gform=create] [name=confirm]', PASSWORD);
    await page.click('form[data-gform=create] button[type=submit]');
    await page.waitForSelector('.recovery-code', { timeout: 30_000 });
    await page.check('form[data-gform=recovered] [name=written]');
    await page.click('form[data-gform=recovered] button[type=submit]');
    await appVisible(page);
    await fillSetup(page, 'Bestandsbedrijf');
    await savedChip(page);
    await addContact(page, 'Klant in bestand');
    await savedChip(page);
    const fileText = await page.evaluate(async () => {
      const handle = await (await navigator.storage.getDirectory()).getFileHandle('lumika.vault');
      return (await handle.getFile()).text();
    });
    check('bestand: het bestand is een Lumika-kluis zonder leesbare tekst', fileText.includes('"lumika-vault"') && !fileText.includes('Bestandsbedrijf') && !fileText.includes('Klant in bestand'));
    check('bestand: er is niets in Drive gezet', drive.files.size === 1);
    const stored = await keys(page);
    check('bestand: ook hier staan geen boekhoudgegevens in de browser', !stored.includes('lumika.data'), stored.join(','));

    await page.reload();
    await gateVisible(page);
    eq('bestand: na verversen vraagt de app om het wachtwoord', await gateTitle(page), 'Kluis openen');
    check('bestand: er wordt niet om een Google-login gevraagd', !(await page.locator('#gate').innerText()).includes('Inloggen bij Google'));
    // The remembered file handle itself cannot be reloaded in this test browser (headless Chromium crashes when it
    // reads a private-file-system handle back from IndexedDB), so the file is opened again through the picker.
    await page.click('[data-g=other-place]');
    await page.waitForSelector('[data-g=file-open]');
    await page.click('[data-g=file-open]');
    await page.waitForSelector('form[data-gform=unlock]');
    await unlock(page);
    await appVisible(page);
    await go(page, 'contacten');
    check('bestand: na het wachtwoord staat alles er weer', (await page.locator('#view').innerText()).includes('Klant in bestand'));
    await context.close();
  }

  // --- 8b. A vault that holds something else (the test page makes one in the same Drive) -------------------------
  {
    const kept = new Map(drive.files);
    drive.files.clear();
    const { file } = await createVault({ password: PASSWORD, data: { notes: [{ text: 'regel 1' }] }, iterations: 1000 });
    drive.files.set('other', { text: JSON.stringify(file) });
    const { context, page } = await device();
    await gateVisible(page);
    await page.click('[data-g=drive]');
    await page.waitForSelector('form[data-gform=unlock]');
    await unlock(page);
    await page.waitForSelector('.gate-error');
    const foreignError = await page.locator('.gate-error').innerText();
    check('andere kluis: een kluis met iets anders erin wordt netjes geweigerd', foreignError.includes('geen boekhouding'), foreignError);
    check('andere kluis: de app blijft dicht en er wordt niets bewaard', (await page.locator('#app').isHidden()) && !(await keys(page)).includes('lumika.data'));
    const before = drive.files.get('other').text;
    await page.waitForTimeout(2500);
    eq('andere kluis: het bestand in Drive is onaangeroerd', drive.files.get('other').text, before);
    await context.close();
    drive.files.clear();
    for (const [id, value] of kept) drive.files.set(id, value);
  }

  // --- 9. The Content-Security-Policy is really enforced -------------------------------------------------
  check('geen scriptfouten in de browser', errors.length === 0, errors.join(' | '));
  {
    const { context, page } = await device();
    await gateVisible(page);
    const policy = await page.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute('content');
    check('beveiligingsbeleid: de pagina heeft een Content-Security-Policy', Boolean(policy) && policy.includes("default-src 'none'"));
    check('beveiligingsbeleid: scripts worden alleen op hash toegestaan, niet met unsafe-inline', /script-src 'sha256-[^']+'/.test(policy) && !/script-src[^;]*unsafe-inline/.test(policy));
    const foreign = await page.evaluate(() => fetch('https://example.org/').then(() => 'allowed', () => 'blocked'));
    eq('beveiligingsbeleid: een verbinding met een vreemde website wordt geblokkeerd', foreign, 'blocked');
    const injected = await page.evaluate(() => {
      window.__injected = false;
      const tag = document.createElement('script');
      tag.textContent = 'window.__injected = true';
      document.body.append(tag);
      return window.__injected;
    });
    eq('beveiligingsbeleid: een ingevoegd script draait niet', injected, false);
    const fontsLocal = await page.evaluate(async () => {
      await document.fonts.ready;
      return [...document.fonts].filter((f) => f.status === 'loaded' || f.status === 'unloaded').map((f) => f.family.replaceAll('"', ''));
    });
    check('lettertypen: ze zitten in het bestand zelf (geen aanvraag bij Google Fonts)', ['Familjen Grotesk', 'Public Sans', 'DM Mono'].every((f) => fontsLocal.includes(f)), fontsLocal.join(','));
    await context.close();
    errors.length = 0; // the two refusals above are the point of this section
  }

} finally {
  await browser.close();
  server.close();
}

if (failures.length) {
  console.error(`\nStartscherm en kluis: ${failures.length} mislukt\n- ${failures.join('\n- ')}`);
  process.exit(1);
}
console.log(`Startscherm en kluis: ${passed} controles geslaagd`);
