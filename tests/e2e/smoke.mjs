// Browser tests against the built single file (dist/index.html), with the date fixed at 2026-11-08.
// Run with `npm run test:e2e` after `npm run build`. Exits with a non-zero code on any failure.
import { chromium } from 'playwright';
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'node:http';
import worker from '../../worker/src/index.js';
import { mockBunq, payment } from '../helpers/mock-bunq.js';
import { fakeAppsScript, SCRIPT_URL } from '../helpers/fake-apps-script.js';
import { mockMoneybird, TOKEN as MB_TOKEN } from '../helpers/mock-moneybird.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
// The page is served over local http, like the real thing. Chromium's localStorage on file:// sometimes comes back
// empty after a reload, which made these tests flaky.
const appHtml = readFileSync(join(root, 'dist', 'index.html'));
const appServer = createServer((_req, res) => {
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(appHtml);
});
await new Promise((resolve) => appServer.listen(0, '127.0.0.1', resolve));
const URL_APP = `http://127.0.0.1:${appServer.address().port}/`;
const FIXED_NOW = new Date('2026-11-08T12:00:00+01:00');
const baseline = JSON.parse(readFileSync(join(root, 'tests/e2e/fixtures/baseline-v1.0.json'), 'utf8'));
const legacy = readFileSync(join(root, 'tests/e2e/fixtures/legacy-v1.json'), 'utf8');
const tmp = mkdtempSync(join(tmpdir(), 'lumika-e2e-'));

const failures = [];
let passed = 0;
const check = (name, ok, detail = '') => {
  if (ok) passed++;
  else failures.push(`${name}${detail ? ` — ${detail}` : ''}`);
};
const eq = (name, actual, expected) => check(name, actual === expected, `verwacht ${JSON.stringify(expected)}, kreeg ${JSON.stringify(actual)}`);
const flat = (text) => text.replace(/\s+/g, ' ').trim();

const browser = await chromium.launch();
const pageErrors = [];

async function open({ viewport = { width: 1280, height: 900 }, init, colorScheme } = {}) {
  const context = await browser.newContext({ viewport, locale: 'nl-NL', timezoneId: 'Europe/Amsterdam', acceptDownloads: true, colorScheme });
  const page = await context.newPage();
  page.on('pageerror', (e) => pageErrors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error' && !/fonts\.g|ERR_|Failed to load resource/.test(m.text())) pageErrors.push(`console: ${m.text()}`);
  });
  await page.clock.setFixedTime(FIXED_NOW);
  // These tests are about the app itself, with data kept in the browser the way it was before the vault.
  // The vault and the start screen have their own test file (vault-app.mjs).
  await page.addInitScript(() => {
    try {
      if (!localStorage.getItem('lumika.mode')) localStorage.setItem('lumika.mode', 'browser');
    } catch {
      /* blocked storage: the app falls back to memory */
    }
  });
  if (init) await page.addInitScript(init);
  await page.goto(URL_APP);
  return { context, page };
}
const go = async (page, hash) => {
  await page.evaluate((h) => { location.hash = h; }, hash);
  await page.waitForTimeout(60);
};
const stored = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('lumika.data')));
const rows = (page) => page.locator('#view tbody tr').count();
const submit = async (page, form) => {
  await page.click(`form[data-form=${form}] button[type=submit]`);
  await page.waitForTimeout(80);
};

// --- 1. Demo data against the v1.0 baseline ----------------------------------------------------
// Sales-only figures must match exactly. Expense figures may differ by cents: v1.0 added up
// unrounded floating point btw, v1.1 rounds the btw of every document to whole cents.
const NUMBER = /-?\d{1,3}(?:\.\d{3})*(?:,\d+)?|-?\d+(?:,\d+)?/g;
const parseNl = (s) => Number(s.replace(/\./g, '').replace(',', '.'));
function sameFigures(name, actual, expected, tolerance) {
  const shape = (s) => s.replace(NUMBER, '#');
  eq(`${name}: tekst`, shape(actual), shape(expected));
  const a = actual.match(NUMBER) ?? [];
  const e = expected.match(NUMBER) ?? [];
  eq(`${name}: aantal getallen`, a.length, e.length);
  e.forEach((token, i) => {
    if (a[i] === undefined) return;
    const money = token.includes(',');
    const diff = Math.abs(parseNl(a[i]) - parseNl(token));
    check(`${name}: getal ${i + 1} (${token})`, money ? diff <= tolerance : diff === 0, `kreeg ${a[i]}`);
  });
}
{
  const { context, page } = await open();
  eq('welkom toont kop', flat(await page.locator('h1').first().innerText()), 'Boekhouden voor kleine ondernemers');
  await page.click('[data-act=demo]');
  await page.waitForTimeout(150);
  const exactViews = new Set(['verkoop', 'terugkerend', 'contacten', 'uren', 'verhuur', 'transport']);
  for (const view of Object.keys(baseline)) {
    await go(page, view);
    const want = baseline[view];
    // The dashboard is a set of widgets now: the btw table and the module overviews hold the old rows.
    const dashboard = view === 'overzicht';
    eq(`demo ${view}: aantal rijen`, dashboard ? (await page.locator('#view [data-widget=tax] tbody tr').count()) + (await page.locator('#view .modgrid tbody tr').count()) : await rows(page), want.rows);
    const tol = exactViews.has(view) ? 0 : 0.6;
    const pick = async (selector, joiner = ' ') => ((await page.locator(selector).count()) ? flat((await page.locator(selector).allInnerTexts()).join(joiner)) : '');
    if (want.stats) sameFigures(`demo ${view}: kerncijfers`, await pick('.stats'), want.stats, tol);
    if (want.foot.length) sameFigures(`demo ${view}: totaalregel`, await pick(dashboard ? '#view [data-widget=tax] tfoot tr' : '#view tfoot tr', ' | '), flat(want.foot.join(' | ')), tol);
    if (want.attention) sameFigures(`demo ${view}: aandacht`, await pick('.attn'), want.attention, tol);
    if (want.widgets) sameFigures(`demo ${view}: modules`, await pick('.modgrid'), want.widgets, tol);
  }
  // sales-only totals must be exact
  await go(page, 'verkoop');
  eq('demo verkoop totaal exact', flat(await page.locator('#view tfoot tr').innerText()), flat(baseline.verkoop.foot[0]));
  await context.close();
}

// --- 2. KOR, webshop fee, recurring subscription ------------------------------------------------
{
  const { context, page } = await open({ viewport: { width: 390, height: 844 }, colorScheme: 'dark' });
  await page.fill('input[name=name]', 'Mijn Webshop');
  await page.check('input[name=kor][value=yes]');
  await page.check('input[name=mod_webshop]');
  await page.check('input[name=mod_uren]');
  await submit(page, 'welcome');
  check('KOR-paneel zichtbaar', (await page.locator('#view [data-widget=tax]').innerText()).includes('KOR-grens 2026'));
  await go(page, 'verkoop');
  check('KOR: geen btw-keuze in het verkoopformulier', (await page.locator('form[data-form=inc] [name=vatRate]').count()) === 0);
  await page.fill('form[data-form=inc] [name=party]', 'Klant A');
  await page.fill('form[data-form=inc] [name=amount]', '15000');
  await page.fill('form[data-form=inc] [name=x_fee]', '12,50');
  await submit(page, 'inc');
  await go(page, 'overzicht');
  const panel = flat(await page.locator('#view [data-widget=tax]').innerText());
  check('KOR 75% waarschuwing', panel.includes('Let op') && panel.includes('€ 15.000,00') && panel.includes('€ 5.000,00'), panel);
  const stats = flat(await page.locator('.stats').innerText());
  check('webshop-kosten tellen mee', stats.includes('KOSTEN € 12,50') && stats.includes('WINST € 14.987,50'), stats);
  await go(page, 'terugkerend');
  await page.fill('form[data-form=rec] [name=party]', 'Shopify');
  await page.fill('form[data-form=rec] [name=desc]', 'Abonnement {maand} {jaar}');
  await page.fill('form[data-form=rec] [name=amount]', '36');
  await page.fill('form[data-form=rec] [name=start]', '2026-09-10');
  await submit(page, 'rec');
  await go(page, 'uitgaven');
  const texts = (await page.locator('#view tbody tr').allInnerTexts()).map(flat);
  eq('abonnement: twee boekingen (sep, okt)', texts.length, 2);
  check('abonnement: tokens ingevuld', texts.some((t) => t.includes('Abonnement oktober 2026')) && texts.some((t) => t.includes('Abonnement september 2026')), texts.join(' | '));
  // idempotence: reloading never duplicates
  const before = (await stored(page)).entries.length;
  await page.reload();
  await page.waitForTimeout(150);
  await page.reload();
  await page.waitForTimeout(150);
  eq('herladen maakt geen dubbele boekingen', (await stored(page)).entries.length, before);
  await context.close();
}

// --- 3. Rentals: normal, and the confirmation for many bookings ----------------------------------
{
  const { context, page } = await open();
  await page.fill('input[name=name]', 'Test BV');
  await page.check('input[name=mod_verhuur]');
  await page.check('input[name=mod_transport]');
  await submit(page, 'welcome');
  await go(page, 'verhuur');
  const fillRental = async (name, start) => {
    await page.fill('form[data-form=rental] [name=name]', name);
    await page.fill('form[data-form=rental] [name=tenant]', 'Huurder X');
    await page.fill('form[data-form=rental] [name=rent]', '1000');
    await page.selectOption('form[data-form=rental] [name=vatRate]', '21');
    await page.fill('form[data-form=rental] [name=start]', start);
    await submit(page, 'rental');
  };
  await fillRental('Loods Z', '2026-08-01');
  let data = await stored(page);
  const invoices = data.entries.filter((e) => e.type === 'inc');
  eq('huur: vier facturen (aug t/m nov)', invoices.length, 4);
  eq('huur: oplopende nummers', invoices.map((e) => e.number).sort().join(','), '2026-0001,2026-0002,2026-0003,2026-0004');
  check('huur: geen bevestiging bij weinig facturen', (await page.locator('#banner .banner.warn').count()) === 0);

  // 23 invoices needs a confirmation. Cancelling must change nothing.
  await fillRental('Loods Y', '2025-01-01');
  const banner = flat(await page.locator('#banner').innerText());
  check('bevestiging gevraagd bij 23 facturen', banner.includes('23 huurfacturen'), banner);
  eq('nog niets aangemaakt voor bevestiging', (await stored(page)).entries.length, 4);
  await page.click('[data-act=pending-no]');
  await page.waitForTimeout(60);
  eq('annuleren laat alles ongemoeid', (await stored(page)).moduleData.verhuur.rentals.length, 1);
  await fillRental('Loods Y', '2025-01-01');
  await page.click('[data-act=pending-yes]');
  await page.waitForTimeout(100);
  data = await stored(page);
  eq('bevestigen maakt 23 extra facturen', data.entries.length, 4 + 23);
  eq('twee objecten', data.moduleData.verhuur.rentals.length, 2);

  // an absurd start date is refused
  await page.fill('form[data-form=rental] [name=name]', 'Oud');
  await page.fill('form[data-form=rental] [name=rent]', '10');
  await page.fill('form[data-form=rental] [name=start]', '1990-01-01');
  await submit(page, 'rental');
  check('meer dan 240 facturen wordt geweigerd', (await page.locator('form[data-form=rental] .err').innerText()).includes('240'));
  eq('en maakt niets aan', (await stored(page)).entries.length, 4 + 23);

  // vehicle, trip, linked expense, edit and delete
  await go(page, 'transport');
  await page.fill('form[data-form=vehicle] [name=name]', 'Bus');
  await submit(page, 'vehicle');
  await page.fill('form[data-form=trip] [name=km]', '200');
  await page.selectOption('form[data-form=trip] [name=vehicle]', { index: 1 });
  await submit(page, 'trip');
  await go(page, 'uitgaven');
  await page.fill('form[data-form=exp] [name=party]', 'Shell');
  await page.fill('form[data-form=exp] [name=amount]', '121');
  await page.selectOption('form[data-form=exp] [name=cat]', 'Brandstof');
  await page.selectOption('form[data-form=exp] [name=x_vehicle]', { index: 1 });
  check('uitgave-voorbeeld rekent btw uit', flat(await page.locator('form[data-form=exp] .preview').innerText()).includes('€ 21,00'));
  await submit(page, 'exp');
  await go(page, 'transport');
  const vehicleRow = flat(await page.locator('#view tbody tr').first().innerText());
  check('voertuig: km, kosten en kosten per km', vehicleRow.includes('200') && vehicleRow.includes('€ 100,00') && vehicleRow.includes('€ 0,50'), vehicleRow);
  await go(page, 'uitgaven');
  await page.click('#view tbody tr:first-child [data-act=edit]');
  eq('bewerken: bedrag staat ingevuld', await page.inputValue('form[data-form=exp] [name=amount]'), '121,00');
  await page.fill('form[data-form=exp] [name=amount]', '242');
  await submit(page, 'exp');
  check('bewerken: nieuw bedrag zichtbaar', flat(await page.locator('#view tbody tr').first().innerText()).includes('€ 242,00'));
  await page.click('#view tbody tr:first-child [data-act=del]');
  check('verwijderen vraagt bevestiging', flat(await page.locator('#view tbody tr:first-child .act').innerText()).includes('Zeker?'));
  await page.click('#view tbody tr:first-child [data-act=del-yes]');
  await page.waitForTimeout(80);
  eq('verwijderd', await rows(page), 1); // empty-state row remains
  check('lege toestand getoond', flat(await page.locator('#view tbody').innerText()).includes('Nog geen uitgaven'));

  // deleting a rental stops its schedule but keeps the invoices
  await go(page, 'verhuur');
  const first = await page.locator('#view tbody tr [data-act=del]').first();
  await first.click();
  await page.click('#view tbody [data-act=del-yes]');
  await page.waitForTimeout(80);
  data = await stored(page);
  eq('object verwijderd', data.moduleData.verhuur.rentals.length, 1);
  eq('facturen blijven staan', data.entries.length, 4 + 23);
  eq('schema van het object is weg', data.recurring.length, 1);

  // backup, csv, restore, bad file, legacy backup
  await go(page, 'instellingen/gegevens');
  const [download] = await Promise.all([page.waitForEvent('download'), page.click('#view [data-act=backup]')]);
  const backupPath = join(tmp, 'backup.json');
  await download.saveAs(backupPath);
  const backup = JSON.parse(readFileSync(backupPath, 'utf8'));
  check('back-up heeft kop en schemaversie', backup.app === 'lumika' && backup.schemaVersion === 10 && backup.format === 1);
  eq('back-up bevat alle boekingen', backup.data.entries.length, 4 + 23);
  const [csvDownload] = await Promise.all([page.waitForEvent('download'), page.click('[data-act=csv]')]);
  const csvPath = join(tmp, 'export.csv');
  await csvDownload.saveAs(csvPath);
  const csv = readFileSync(csvPath, 'utf8');
  check('csv: BOM, kop en decimale komma', csv.startsWith('﻿Soort;Datum') && csv.includes('1000,00') && csv.includes('Rit'));

  const fresh = await open();
  await fresh.page.setInputFiles('input[data-file=restore]', backupPath);
  await fresh.page.waitForTimeout(300);
  eq('terugzetten in lege app', (await stored(fresh.page)).entries.length, 4 + 23);
  await fresh.context.close();

  const badPath = join(tmp, 'bad.json');
  writeFileSync(badPath, '{"x":1}');
  const bad = await open();
  await bad.page.setInputFiles('input[data-file=restore]', badPath);
  await bad.page.waitForTimeout(200);
  check('verkeerd bestand: melding en welkom blijft', (await bad.page.locator('#toast').innerText()).includes('geen Lumika-back-up') && (await bad.page.locator('h1').first().innerText()).includes('Boekhouden'));
  const brokenPath = join(tmp, 'broken.json');
  const broken = structuredClone(backup);
  broken.data.entries[0].amount = 12.5; // a float is not a valid amount in cents
  writeFileSync(brokenPath, JSON.stringify(broken));
  await bad.page.setInputFiles('input[data-file=restore]', brokenPath);
  await bad.page.waitForTimeout(200);
  check('back-up met kommagetal als bedrag wordt geweigerd', (await bad.page.locator('#toast').innerText()).includes('kan niet worden teruggezet'));
  eq('en er is niets opgeslagen', await bad.page.evaluate(() => localStorage.getItem('lumika.data')), null);
  const legacyPath = join(tmp, 'legacy-backup.json');
  writeFileSync(legacyPath, JSON.stringify({ app: 'lumika', v: 1, exported: '2026-01-01T00:00:00Z', data: JSON.parse(legacy) }));
  await bad.page.setInputFiles('input[data-file=restore]', legacyPath);
  await bad.page.waitForTimeout(300);
  const migrated = await stored(bad.page);
  check('v1-back-up wordt omgezet naar centen', migrated.schemaVersion === 10 && migrated.entries[0].amount === 45050 && migrated.moduleData.uren.hours[0].hours100 === 150);
  await bad.context.close();

  // user text is shown as text, never run
  await go(page, 'verkoop');
  await page.fill('form[data-form=inc] [name=party]', '<img src=x onerror=window.__x=1>');
  await page.fill('form[data-form=inc] [name=amount]', '5');
  await submit(page, 'inc');
  eq('geen script uitgevoerd', await page.evaluate(() => window.__x === 1), false);
  check('tekst getoond als tekst', flat(await page.locator('#view tbody').innerText()).includes('<img src=x'));
  await go(page, 'terugkerend');
  await page.selectOption('form[data-form=rec] [name=kind]', 'inc');
  check('terugkerend: uitgavevelden verborgen bij verkoop', await page.locator('form[data-form=rec] label[data-for=exp]').first().isHidden());
  await context.close();
}

// --- 4. Input validation messages --------------------------------------------------------------
{
  const { context, page } = await open();
  await submit(page, 'welcome');
  await go(page, 'verkoop');
  await page.fill('form[data-form=inc] [name=amount]', 'abc');
  await submit(page, 'inc');
  check('ongeldig bedrag geeft melding', (await page.locator('form[data-form=inc] .err').innerText()).includes('bedrag'));
  await page.fill('form[data-form=inc] [name=amount]', '49.95');
  check('punt als decimaalteken wordt begrepen', flat(await page.locator('form[data-form=inc] .preview').innerText()).includes('€ 10,49'));
  await page.fill('form[data-form=inc] [name=amount]', '1.500');
  check('1.500 is duizendvijfhonderd euro', flat(await page.locator('form[data-form=inc] .preview').innerText()).includes('€ 315,00'));
  await context.close();
}

// --- 5. Data coming from the old version, and unreadable data ------------------------------------
{
  const { context, page } = await open({ init: `if (!localStorage.getItem('lumika.data') && !localStorage.getItem('lumika.v1')) localStorage.setItem('lumika.v1', ${JSON.stringify(legacy)});` });
  const stats = flat(await page.locator('.stats').innerText());
  check('v1-gegevens worden overgenomen', stats.includes('OMZET € 450,50') && stats.includes('KOSTEN € 8,26'), stats);
  const data = await stored(page);
  eq('nieuwe opslag is schema 10', data.schemaVersion, 10);
  check('oude opslag blijft als vangnet staan', await page.evaluate(() => localStorage.getItem('lumika.v1') !== null));
  await context.close();
}
{
  const { context, page } = await open({ init: `if (!localStorage.getItem('lumika.data')) localStorage.setItem('lumika.data', '{kapot');` });
  check('corrupte opslag: melding getoond', flat(await page.locator('#banner').innerText()).includes('niet worden gelezen'));
  eq('corrupte opslag: kopie bewaard', await page.evaluate(() => localStorage.getItem('lumika.corrupt')), '{kapot');
  check('corrupte opslag: app start leeg', (await page.locator('h1').first().innerText()).includes('Boekhouden'));
  await context.close();
}

// --- 5b. Import: files, check list, booking, importing again, privé page ---------------------------
{
  const dir = join(root, 'tests/fixtures/import');
  const files = ['shopify-orders', 'mollie-settlement', 'shopify-payouts', 'bunq', 'google-ads', 'ing-prive'].map((n) => join(dir, `${n}.csv`));
  const { context, page } = await open();
  await page.check('input[name=kor][value=yes]');
  await submit(page, 'welcome');
  await go(page, 'import');
  await page.setInputFiles('input[data-file=import]', files);
  await page.waitForSelector('.impitem');
  let text = flat(await page.locator('#view').innerText());
  check('import: alle zes bestanden herkend', ['Shopify-bestellingen', 'Mollie-afrekening', 'Shopify-uitbetalingen', 'Google Ads-rapport'].every((t) => text.includes(t)), text.slice(0, 400));
  eq('import: vier bestellingen in de lijst', await page.locator('.impitem:has-text("Bestelling #")').count(), 4);

  // Booking without saying who paid is refused, and nothing is stored.
  await page.click('[data-act=imp-apply]');
  check('import: bron onbekend geeft melding', (await page.locator('#view .err:not([hidden])').first().innerText()).includes('zakelijk of privé'));
  eq('import: niets bewaard na weigering', (await stored(page)).entries.length, 0);

  await page.selectOption('select[data-imp=role][data-id="1"]', 'private');
  await page.locator('[data-act=imp-all-private]').nth(1).click(); // Google payments: paid privately
  const collective = page.locator('.impitem:has-text("Collective") select[data-imp=source]');
  await collective.selectOption('business');
  text = flat(await page.locator('#view').innerText());
  check('import: privérekening alleen gebruikt om te koppelen', text.includes('van je privérekening'), text.slice(-400));
  await page.click('[data-act=imp-apply]');
  check('import: bevestiging gevraagd', flat(await page.locator('#banner').innerText()).includes('Je boekt'));
  eq('import: nog niets bewaard voor bevestiging', (await stored(page)).entries.length, 0);
  await page.click('[data-act=pending-yes]');
  await page.waitForTimeout(100);
  const data = await stored(page);
  eq('import: vier verkopen geboekt', data.entries.filter((e) => e.type === 'inc').length, 4);
  eq('import: omzet is de som van de bestellingen', data.entries.filter((e) => e.type === 'inc').reduce((n, e) => n + e.amount, 0), 11360);
  eq('import: twee kosten (Mollie, Collective)', data.entries.filter((e) => e.type === 'exp').length, 2);
  eq('import: vier Google-betalingen als privé in natura', data.entries.filter((e) => e.type === 'prv' && e.natura).reduce((n, e) => n + e.amount, 0), 5515);
  check('import: geen IBAN of rekeningnummer bewaard', !/\b[A-Z]{2}\d{2}[A-Z]{4}\d{10}\b/.test(JSON.stringify(data)));
  check('import: privérekening niet bewaard', !JSON.stringify(data.bankLines).includes('Supermarkt') && !JSON.stringify(data.bankLines).includes('Naar zakelijk'), '');
  const kept = data.bankLines.find((l) => l.amount === 1500);
  check('import: een niet gekozen bankregel blijft bewaard als niet gekoppeld', kept?.status === 'open' && kept.entryIds.length === 0, JSON.stringify(kept));
  await go(page, 'overzicht');
  const stats = flat(await page.locator('.stats').innerText());
  check('import: omzet en kosten op het overzicht', stats.includes('OMZET € 113,60') && stats.includes('KOSTEN € 46,14'), stats);

  // The same files again must not book anything twice.
  await go(page, 'import');
  await page.setInputFiles('input[data-file=import]', files);
  await page.waitForSelector('.imphead, [data-act=imp-apply]');
  eq('import: opnieuw importeren toont geen bestelling meer', await page.locator('.impitem:has-text("Bestelling #")').count(), 0);
  eq('import: opnieuw importeren: geen kosten meer', await page.locator('.impitem:has-text("Mollie-kosten")').count(), 0);
  await page.selectOption('select[data-imp=role][data-id="1"]', 'private');
  check('import: opnieuw importeren: niets te boeken', await page.locator('[data-act=imp-apply]').isDisabled());
  const before = (await stored(page)).entries.length;
  eq('import: aantal boekingen blijft gelijk', before, data.entries.length);

  await go(page, 'prive');
  const prive = flat(await page.locator('#view').innerText());
  check('privé: stortingen in natura zichtbaar', prive.includes('Stortingen € 55,15') && prive.includes('waarvan in natura € 55,15'), prive.slice(0, 300));
  await page.fill('form[data-form=prv] [name=amount]', '15,00');
  await page.fill('form[data-form=prv] [name=desc]', 'Eigen inleg');
  await submit(page, 'prv');
  check('privé: eigen storting toegevoegd', flat(await page.locator('#view').innerText()).includes('Stortingen € 70,15'));
  await go(page, 'overzicht');
  const after = flat(await page.locator('.stats').innerText());
  check('privé: telt niet mee voor omzet en kosten', after.includes('OMZET € 113,60') && after.includes('KOSTEN € 46,14'), after);

  // Foreign supplier warning
  await go(page, 'uitgaven');
  await page.fill('form[data-form=exp] [name=party]', 'Buitenlandse Dienst');
  await page.fill('form[data-form=exp] [name=amount]', '20,00');
  await page.check('form[data-form=exp] [name=foreign]');
  await submit(page, 'exp');
  check('buitenland: waarschuwing bij uitgaven', flat(await page.locator('#view').innerText()).includes('buitenlandse leverancier'));
  await go(page, 'overzicht');
  check('buitenland: waarschuwing op overzicht', flat(await page.locator('#view .attn').innerText()).includes('buitenlandse leverancier'));
  const csv = await page.evaluate(() => document.title);
  check('app blijft werken', csv.startsWith('Lumika'));
  await context.close();
}

// --- 5b2. PayPal-transacties and the import button on Verkopen --------------------------------------
{
  const dir = join(root, 'tests/fixtures/import');
  const files = ['shopify-orders', 'paypal-transactions'].map((n) => join(dir, `${n}.csv`));
  const { context, page } = await open();
  await page.check('input[name=kor][value=yes]');
  await submit(page, 'welcome');

  // The button on Verkopen leads to the import page.
  await go(page, 'verkoop');
  await page.click('#view a.btn:has-text("Orders importeren")');
  await page.waitForSelector('input[data-file=import]', { state: 'attached' });
  check('verkopen: de knop opent het importscherm', (await page.evaluate(() => location.hash)) === '#import' && (await page.locator('#view h2, #view h1').first().innerText()).includes('Importeren'));
  check('import: uitleg voor dropshipping staat bovenaan', flat(await page.locator('#view').innerText()).includes('Dropshipping?'));

  await page.setInputFiles('input[data-file=import]', files);
  await page.waitForSelector('.impitem');
  const text = flat(await page.locator('#view').innerText());
  check('paypal: bestand herkend', text.includes('PayPal-transacties') && text.includes('3 klantbetalingen, 1 opname; 4 andere regels genegeerd'), text.slice(0, 500));
  check('paypal: controle in de lijst', text.includes('3 klantbetalingen, 3 gekoppeld aan een bestelling') || text.includes('3 klantbetalingen, 2 gekoppeld aan een bestelling'), text.slice(0, 900));
  eq('paypal: drie kostenregels', await page.locator('.impitem:has-text("PayPal-kosten")').count(), 3);
  check('paypal: geen namen of privéaankopen op het scherm', !text.includes('Test Klant') && !text.includes('Testwinkel') && !text.includes('Test Abonnement') && !text.includes('example.test'), '');

  await page.click('[data-act=imp-apply]');
  await page.click('[data-act=pending-yes]');
  await page.waitForTimeout(100);
  const data = await stored(page);
  eq('paypal: omzet komt alleen uit de bestellingen', data.entries.filter((e) => e.type === 'inc').length, 4);
  const fees = data.entries.filter((e) => e.type === 'exp' && e.party === 'PayPal');
  eq('paypal: drie PayPal-kosten geboekt', fees.length, 3);
  eq('paypal: kosten zijn de som van de kosten in het bestand', fees.reduce((n, e) => n + e.amount, 0), 140 + 120 + 200);
  check('paypal: geen persoonsgegevens bewaard', !/Test Klant|Teststraat|example\.test|Testwinkel/.test(JSON.stringify(data)));
  await context.close();
}

// --- 5c. Bonnen: photos, linking, deleting, backup with photos, import match, phone layout ----------
{
  const photos = ['bon-testwinkel', 'bon-kantoor'].map((n) => join(root, 'tests/fixtures/receipts', `${n}.jpg`));
  const { context, page } = await open();
  await page.check('input[name=kor][value=yes]');
  await submit(page, 'welcome');
  await go(page, 'bonnen');
  await page.setInputFiles('#view input[data-file=receipt] >> nth=1', photos);
  await page.waitForSelector('.rcard >> nth=1');
  let data = await stored(page);
  eq('bonnen: twee bonnen bewaard', data.receipts.length, 2);
  check('bonnen: foto is verkleind', data.receipts.every((r) => r.size > 0 && r.size < 400000), JSON.stringify(data.receipts.map((r) => r.size)));
  await page.waitForFunction(() => [...document.querySelectorAll('img[data-photo]')].every((i) => i.naturalWidth > 0));
  const widths = await page.$$eval('img[data-photo]', (list) => list.map((i) => i.naturalWidth));
  eq('bonnen: de brede foto is verkleind tot 1600 pixels', Math.max(...widths), 1600);
  check('bonnen: geen filenaam bewaard', !JSON.stringify(data).includes('bon-testwinkel') && !JSON.stringify(data).includes('.jpg'));

  // Edit the first receipt so it can be matched
  await page.click('.rcard >> nth=0 >> text=Wijzig');
  await page.fill('form[data-form=rcpt] [name=party]', 'Testwinkel BV');
  await page.fill('form[data-form=rcpt] [name=date]', '2026-11-12');
  await page.fill('form[data-form=rcpt] [name=amount]', '14,64');
  await submit(page, 'rcpt');
  data = await stored(page);
  check('bonnen: gegevens op de bon bewaard', data.receipts.some((r) => r.amount === 1464 && r.date === '2026-11-12'));

  // An expense with the same amount: the receipt is suggested, linking marks it
  await go(page, 'uitgaven');
  await page.fill('form[data-form=exp] [name=party]', 'Testwinkel BV');
  await page.fill('form[data-form=exp] [name=amount]', '14,64');
  await page.fill('form[data-form=exp] [name=date]', '2026-11-13');
  await page.uncheck('form[data-form=exp] [name=receipt]');
  await submit(page, 'exp');
  await go(page, 'bonnen');
  await page.click('.rcard:has-text("Testwinkel BV") summary');
  check('bonnen: uitgave met gelijk bedrag wordt voorgesteld', await page.locator('.rcard .suggest button').count() === 1);
  await page.click('.rcard .suggest button');
  await page.waitForTimeout(80);
  data = await stored(page);
  const linked = data.receipts.find((r) => r.entryId);
  check('bonnen: gekoppeld aan de uitgave', Boolean(linked) && data.entries.find((e) => e.id === linked.entryId).receipt === true);

  // A second photo straight onto the expense
  await go(page, 'uitgaven');
  check('uitgaven: foto-label zichtbaar', flat(await page.locator('#view tbody').innerText()).includes('Foto'));
  await page.setInputFiles('#view tbody input[data-file=receipt]', photos[1]);
  await page.waitForTimeout(400);
  data = await stored(page);
  eq('uitgaven: derde bon bewaard en gekoppeld', data.receipts.filter((r) => r.entryId).length, 2);
  check('uitgaven: twee foto\'s getoond', flat(await page.locator('#view tbody').innerText()).includes("2 foto's"));

  // Deleting the expense keeps the receipts (open again), or removes the photos too
  await page.click('#view tbody [data-act=del]');
  check('uitgaven: verwijderen vraagt naar de foto', flat(await page.locator('#view tbody').innerText()).includes('Verwijder ook de foto'));
  await page.click('#view tbody [data-act=del-yes]');
  await page.waitForTimeout(80);
  data = await stored(page);
  check('uitgaven: bonnen blijven open bewaard', data.receipts.length === 3 && data.receipts.every((r) => !r.entryId), JSON.stringify(data.receipts.map((r) => r.entryId)));

  // Backup with photos, wipe, restore
  await go(page, 'instellingen/gegevens');
  check('back-up: vinkje voor foto\'s', await page.locator('#bk-photos').isChecked());
  const [download] = await Promise.all([page.waitForEvent('download'), page.click('#view [data-act=backup]')]);
  const backupPath = join(tmp, 'met-fotos.json');
  await download.saveAs(backupPath);
  const backup = JSON.parse(readFileSync(backupPath, 'utf8'));
  eq('back-up: drie foto\'s in het bestand', Object.keys(backup.photos ?? {}).length, 3);
  check('back-up: alleen JPEG-data', Object.values(backup.photos).every((u) => u.startsWith('data:image/jpeg;base64,')));
  await page.click('[data-act=wipe]');
  await page.click('[data-act=wipe-yes]');
  await page.waitForTimeout(200);
  await page.setInputFiles('input[data-file=restore]', backupPath);
  await page.waitForTimeout(500);
  await go(page, 'bonnen');
  await page.waitForSelector('.rcard');
  await page.waitForFunction(() => document.querySelectorAll('img[data-photo]').length === 3 && [...document.querySelectorAll('img[data-photo]')].every((i) => i.naturalWidth > 0), null, { timeout: 5000 });
  eq('back-up: drie bonnen met foto teruggezet', await page.locator('.rcard').count(), 3);

  // Import: the bank debit gets the receipt that fits
  const csv = '"Date","Interest Date","Amount","Account","Counterparty","Name","Description"\n"2026-11-13","2026-11-13","-14,64","NL00BUNQ0000000001","NL00TEST0000000099","Testwinkel BV","Boodschappen"\n';
  const bankPath = join(tmp, 'bank-bon.csv');
  writeFileSync(bankPath, csv);
  await go(page, 'import');
  await page.setInputFiles('input[data-file=import]', bankPath);
  await page.waitForSelector('.impitem');
  await page.selectOption('select[data-imp=action]', 'expense');
  await page.waitForTimeout(60);
  const picked = await page.locator('select[data-imp=receipt]').inputValue();
  check('import: de passende bon is voorgekozen', picked !== '', picked);
  await page.click('[data-act=imp-apply]');
  await page.click('[data-act=pending-yes]');
  await page.waitForTimeout(100);
  data = await stored(page);
  const exp = data.entries.find((e) => e.type === 'exp');
  check('import: uitgave gekoppeld aan de bon', Boolean(exp) && exp.receipt === true && data.receipts.filter((r) => r.entryId === exp.id).length === 1);
  check('import: bedrag komt van de bank', exp.amount === 1464);
  await go(page, 'overzicht');
  check('overzicht: open bonnen gemeld', flat(await page.locator('#view .attn').innerText()).includes('nog niet gekoppeld'));
  await context.close();
}

{
  // Phone layout: tab bar, plus button, sheets, no sideways scrolling
  const { context, page } = await open({ viewport: { width: 390, height: 844 } });
  await page.check('input[name=kor][value=yes]');
  await submit(page, 'welcome');
  check('telefoon: tabbalk zichtbaar', await page.locator('#tabbar').isVisible());
  check('telefoon: zijmenu verborgen', !(await page.locator('#nav').isVisible()));
  check('telefoon: plusknop zichtbaar', await page.locator('#fab').isVisible());
  await page.click('#fab');
  const add = flat(await page.locator('#sheet').innerText());
  check('telefoon: plusmenu met foto maken', add.includes('Foto maken') && add.includes('Kies uit galerij') && add.includes('Bestand uploaden') && add.includes('Uitgave handmatig'), add);
  await page.click('#sheet [data-act=goto-form][data-id=uitgaven]');
  await page.waitForTimeout(100);
  check('telefoon: handmatige uitgave opent het formulier', (await page.evaluate(() => location.hash)) === '#uitgaven' && !(await page.locator('#sheet .sheet-panel').count()));
  await page.click('#tabbar [data-act=sheet-more]');
  const more = flat(await page.locator('#sheet').innerText());
  check('telefoon: meer-menu', ['Bonnen', 'Privé', 'Contacten', 'Instellingen'].every((t) => more.includes(t)), more);
  await page.click('#sheet a:has-text("Bonnen")');
  await page.waitForTimeout(100);
  eq('telefoon: bonnenpagina geopend', await page.evaluate(() => location.hash), '#bonnen');
  for (const route of ['overzicht', 'verkoop', 'uitgaven', 'bonnen', 'import', 'prive', 'instellingen']) {
    await go(page, route);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    check(`telefoon: ${route} past binnen het scherm`, overflow <= 1, `${overflow}px te breed`);
  }
  await context.close();
}

// --- 5d. Bank link (bunq through the Worker, with made-up answers) -------------------------------------
{
  const PROXY = 'https://lumika-test.example.workers.dev';
  const mock = mockBunq({
    apiKey: 'test-key-123',
    payments: [
      payment(7001, '2026-11-02 10:00:00.000000', '-12.34', 'Testwinkel', 'Kantoorspullen'),
      payment(7002, '2026-11-03 08:30:00.000000', '25.00', 'Klant Een', 'Betaling factuur'),
      payment(7003, '2026-11-04 23:30:00.000000', '-9.99', 'Testhosting', 'Abonnement'),
      payment(7000, '2026-09-01 12:00:00.000000', '-1.00', 'Oud', 'Voor de begindatum'),
    ],
  });
  const { context, page } = await open();
  // The page's calls to the Worker are answered by the real Worker code, which asks the mock bunq.
  await page.route(`${PROXY}/**`, async (route) => {
    const req = route.request();
    const request = new Request(req.url(), { method: req.method(), headers: req.headers(), body: req.method() === 'POST' ? req.postData() : undefined });
    const response = await worker.fetch(request, {}, undefined, (url, init) => mock.handle(new Request(url, init)));
    await route.fulfill({ status: response.status, headers: Object.fromEntries(response.headers), body: await response.text() });
  });
  await page.check('input[name=kor][value=yes]');
  await submit(page, 'welcome');
  await go(page, 'import');
  check('bank: koppelformulier zichtbaar', await page.locator('form[data-form=bankconnect]').isVisible());

  await page.fill('form[data-form=bankconnect] [name=proxy]', 'geen adres');
  await page.fill('form[data-form=bankconnect] [name=apikey]', 'test-key-123');
  await submit(page, 'bankconnect');
  check('bank: ongeldig adres geeft een melding', flat(await page.locator('form[data-form=bankconnect] .err').innerText()).includes('geldig adres'));

  await page.fill('form[data-form=bankconnect] [name=proxy]', PROXY);
  await page.fill('form[data-form=bankconnect] [name=apikey]', 'verkeerde-sleutel');
  await submit(page, 'bankconnect');
  await page.waitForSelector('.sec .err:has-text("Invalid API key")');
  check('bank: foute sleutel noemt de stap en het antwoord van bunq', flat(await page.locator('.sec .err').first().innerText()).includes('device-server'));
  check('bank: foute sleutel wordt niet bewaard', (await page.evaluate(() => localStorage.getItem('lumika-bank-link'))) === null);

  await page.fill('form[data-form=bankconnect] [name=apikey]', 'test-key-123');
  await submit(page, 'bankconnect');
  await page.waitForSelector('form[data-form=bankfetch]');
  check('bank: gekoppeld, rekening zichtbaar zonder volledig IBAN', flat(await page.locator('form[data-form=bankfetch] select').innerText()) === 'Zakelijk …6789');
  const link = JSON.parse(await page.evaluate(() => localStorage.getItem('lumika-bank-link')));
  check('bank: sleutels apart bewaard', link.apiKey === 'test-key-123' && link.privateKey.length > 500 && link.accountId === 1001);
  const withoutSecrets = JSON.stringify(await stored(page));
  check('bank: sleutel zit niet in de boekhouddata', !withoutSecrets.includes('test-key-123') && !withoutSecrets.includes(link.privateKey.slice(0, 40)));

  await page.fill('form[data-form=bankfetch] [name=since]', '2026-11-01');
  await submit(page, 'bankfetch');
  await page.waitForSelector('.impitem');
  eq('bank: drie transacties in de controlelijst', await page.locator('.impitem').count(), 3);
  const listText = flat(await page.locator('#view').innerText());
  check('bank: oudere transactie niet opgehaald', !listText.includes('Voor de begindatum'));
  check('bank: late avondbetaling staat op de dag in Nederland', /05 nov 2026|5 nov 2026/.test(listText), listText.slice(0, 400));
  check('bank: tijdstempel van bunq getoond ter controle', listText.includes('2026-11-04 23:30:00.000000'));

  // Book the expense and the incoming payment as matched/skip, then fetch again: nothing twice
  const itemFor = (text) => page.locator('.impitem', { hasText: text });
  await itemFor('Testwinkel').locator('select[data-imp=action]').selectOption('expense');
  await itemFor('Testhosting').locator('select[data-imp=action]').selectOption('open');
  await itemFor('Klant Een').locator('select[data-imp=action]').selectOption('open');
  await page.click('[data-act=imp-apply]');
  await page.click('[data-act=pending-yes]');
  await page.waitForTimeout(100);
  const data = await stored(page);
  check('bank: uitgave geboekt met bunq-sleutel', data.entries.some((e) => e.type === 'exp' && e.src?.startsWith('bunq:7001') && e.amount === 1234), JSON.stringify(data.entries.map((e) => e.src)));
  check('bank: bankregel bewaard zonder IBAN', data.bankLines.some((l) => l.key === 'bunq:7001') && !JSON.stringify(data).includes('NL00TEST'));
  await go(page, 'import');
  await page.fill('form[data-form=bankfetch] [name=since]', '2026-11-01');
  await submit(page, 'bankfetch');
  await page.waitForFunction(() => document.body.innerText.includes('al in Lumika'));
  eq('bank: opnieuw ophalen boekt niets dubbel', await page.locator('.impitem').count(), 0);
  check('bank: melding over al bewaarde regels', flat(await page.locator('#view').innerText()).includes('al in Lumika'));

  // A bank file with the same payment: warned, not selected
  const dupCsv = '"Date","Interest Date","Amount","Account","Counterparty","Name","Description"\n"2026-11-02","2026-11-02","-12,34","NL00BUNQ0000000001","NL00TEST0000000099","Testwinkel","Kantoorspullen"\n';
  const dupPath = join(tmp, 'bank-dubbel.csv');
  writeFileSync(dupPath, dupCsv);
  await page.click('[data-act=imp-clear]');
  await page.setInputFiles('input[data-file=import]', dupPath);
  await page.waitForSelector('.impitem');
  const dup = flat(await page.locator('.impitem').first().innerText());
  check('bank: dezelfde betaling uit een bestand krijgt een waarschuwing', dup.includes('mogelijk dezelfde betaling'), dup);
  eq('bank: die regel staat op Niet bewaren', await page.locator('.impitem select[data-imp=action]').first().inputValue(), 'drop');

  // Disconnect
  await go(page, 'import');
  await page.click('[data-act=bank-disconnect]');
  await page.click('[data-act=bank-disconnect-yes]');
  await page.waitForSelector('form[data-form=bankconnect]');
  check('bank: ontkoppelen verwijdert de sleutels', (await page.evaluate(() => localStorage.getItem('lumika-bank-link'))) === null);
  await context.close();
}

// --- 5d2. Moneybird import (direct from the browser, against a made-up Moneybird) ---------------------
{
  const mock = mockMoneybird();
  const { context, page } = await open();
  let gate = null; // while set, Moneybird "does not answer yet", so the page can be inspected in the middle of a fetch
  await page.route('https://moneybird.com/**', async (route) => {
    if (gate) await gate;
    const req = route.request();
    const response = await mock.handle(new Request(req.url(), { method: req.method(), headers: req.headers() }));
    await route.fulfill({ status: response.status, headers: Object.fromEntries(response.headers), body: await response.text() });
  });
  await page.check('input[name=kor][value=no]');
  await submit(page, 'welcome');
  await go(page, 'import');
  check('moneybird: koppelformulier zichtbaar', await page.locator('form[data-form=mbconnect]').isVisible());
  check('moneybird: tokenveld is een wachtwoordveld', (await page.locator('form[data-form=mbconnect] [name=mbtoken]').getAttribute('type')) === 'password');

  await page.fill('form[data-form=mbconnect] [name=mbtoken]', 'verkeerd-token-1234567890');
  await submit(page, 'mbconnect');
  await page.waitForSelector('.sec .err:has-text("accepteert dit token niet")');
  check('moneybird: fout token staat niet in de melding', !flat(await page.locator('#view').innerText()).includes('verkeerd-token'));
  check('moneybird: fout token wordt niet teruggezet in het veld', (await page.locator('form[data-form=mbconnect] [name=mbtoken]').inputValue()) === '');

  await page.fill('form[data-form=mbconnect] [name=mbtoken]', MB_TOKEN);
  await submit(page, 'mbconnect');
  await page.waitForSelector('form[data-form=mbfetch]');
  const accountsText = flat(await page.locator('form[data-form=mbfetch]').innerText());
  check('moneybird: rekeningen zichtbaar zonder volledig IBAN', accountsText.includes('Zakelijk …6789') && !accountsText.includes('NL00TEST'));
  check('moneybird: rekening in dollars niet te kiezen', await page.locator('input[name=account][value="502"]').isDisabled());
  await page.fill('form[data-form=mbfetch] [name=since]', '2026-10-01');
  await submit(page, 'mbfetch');
  await page.waitForSelector('[data-act=mb-apply]');
  const planText = flat(await page.locator('#view').innerText());
  check('moneybird: controlelijst toont de aantallen', planText.includes('3 verkoopfacturen') && planText.includes('3 uitgaven') && planText.includes('5 bankregels') && planText.includes('3 contacten'), planText.slice(0, 600));
  check('moneybird: overgeslagen onderdelen worden getoond', planText.includes('Overgeslagen ('));
  check('moneybird: per groep staan de redenen met aantallen zichtbaar', flat(await page.locator('[data-group="Verkoopfacturen"]').innerText()).includes('1 × creditfactuur'), flat(await page.locator('[data-group="Verkoopfacturen"]').innerText()));
  check('moneybird: aantallen van wat Moneybird meestuurde', (await page.locator('#view').innerText()).includes('Wat Moneybird meestuurde'));
  await page.click('[data-group="Verkoopfacturen"] summary');
  const skippedText = flat(await page.locator('#view').innerText());
  check('moneybird: overgeslagen factuur met reden', skippedText.includes('Factuur 2026-0003') && skippedText.includes('meerdere btw-tarieven') && skippedText.includes('creditfactuur'), skippedText.slice(0, 800));
  check('moneybird: token is na het ophalen vergeten', (await page.locator('form[data-form=mbfetch]').count()) === 0);
  check('moneybird: er is nog niets geboekt', (await stored(page)).entries.length === 0);
  const sentCalls = mock.log.filter((l) => !l.startsWith('GET '));
  check('moneybird: alleen leesaanroepen', sentCalls.length === 0 && mock.log.length > 5, mock.log.join('\n'));

  await page.click('[data-act=mb-apply]');
  check('moneybird: eerst om bevestiging gevraagd', flat(await page.locator('.banner.warn').innerText()).includes('Boek 3 verkoopfacturen'));
  await page.click('[data-act=pending-yes]');
  await page.waitForTimeout(150);
  const booked = await stored(page);
  eq('moneybird: verkoopfacturen en uitgaven geboekt', `${booked.entries.filter((e) => e.type === 'inc').length}/${booked.entries.filter((e) => e.type === 'exp').length}`, '3/3');
  eq('moneybird: bankregels en contacten', `${booked.bankLines.length}/${booked.contacts.length}`, '5/3');
  eq('moneybird: drie bankregels gekoppeld', booked.bankLines.filter((l) => l.status === 'linked').length, 3);
  check('moneybird: token niet in de data of de opslag', !JSON.stringify(booked).includes(MB_TOKEN) && !(await page.evaluate(() => JSON.stringify({ ...localStorage }))).includes('test-token-abcdefghijklmnop'));
  check('moneybird: geen IBAN in de data', !JSON.stringify(booked).includes('NL00TEST'));

  await go(page, 'verkoop');
  const salesText = flat(await page.locator('#view').innerText());
  check('moneybird: facturen staan in het verkoopoverzicht', salesText.includes('2026-0001') && salesText.includes('2026-0002') && salesText.includes('Piet Proef'));
  await go(page, 'factuurweergave/' + booked.entries.find((e) => e.number === '2026-0001').id);
  check('moneybird: overgenomen factuur toont regels en kenmerk', flat(await page.locator('#view').innerText()).includes('Advies'));

  // A second load adds nothing
  await go(page, 'import');
  await page.fill('form[data-form=mbconnect] [name=mbtoken]', MB_TOKEN);
  await submit(page, 'mbconnect');
  await page.waitForSelector('form[data-form=mbfetch]');
  await page.fill('form[data-form=mbfetch] [name=since]', '2026-10-01');
  await page.uncheck('form[data-form=mbfetch] [name=contacts]');
  let release;
  gate = new Promise((resolve) => { release = resolve; });
  await submit(page, 'mbfetch');
  await page.waitForSelector('form[data-form=mbfetch] button[type=submit][disabled]');
  check('moneybird: tijdens het ophalen blijft de gekozen datum staan', (await page.locator('form[data-form=mbfetch] [name=since]').inputValue()) === '2026-10-01');
  check('moneybird: tijdens het ophalen blijven de vinkjes staan', !(await page.locator('form[data-form=mbfetch] [name=contacts]').isChecked()) && (await page.locator('form[data-form=mbfetch] [name=sales]').isChecked()));
  check('moneybird: tijdens het ophalen blijft de gekozen rekening staan', await page.locator('input[name=account][value="501"]').isChecked());
  gate = null;
  release();
  await page.waitForFunction(() => document.body.innerText.includes('Er is niets nieuws om te boeken'));
  check('moneybird: opnieuw laden boekt niets dubbel', flat(await page.locator('#view').innerText()).includes('staan al in Lumika'));
  check('moneybird: tweede keer geen boekknop', await page.locator('[data-act=mb-apply]').isDisabled());
  await context.close();
}

// --- 5d3. Moneybird through the person's own Google Apps Script (the real Code.gs against a made-up Moneybird) -----
{
  const script = fakeAppsScript(mockMoneybird());
  const { context, page } = await open();
  const methods = [];
  const addresses = [];
  await page.route('https://script.google.com/**', async (route) => {
    const req = route.request();
    methods.push(req.method());
    addresses.push(req.url());
    const response = await script.fetchImpl(req.url(), { method: req.method(), headers: req.headers(), body: req.postData() ?? '' });
    await route.fulfill({ status: response.status, headers: { 'content-type': 'application/json', 'access-control-allow-origin': '*' }, body: await response.text() });
  });
  await page.check('input[name=kor][value=no]');
  await submit(page, 'welcome');
  await go(page, 'import');

  await page.fill('form[data-form=mbconnect] [name=mbtoken]', MB_TOKEN);
  await page.fill('form[data-form=mbconnect] [name=mbproxy]', 'https://script.google.com/macros/s/AKfycbTEST0123456789abcdef/dev');
  await submit(page, 'mbconnect');
  await page.waitForSelector('.sec .err:has-text("/exec")');
  check('moneybird-script: een /dev-adres wordt met uitleg geweigerd', methods.length === 0);

  await page.fill('form[data-form=mbconnect] [name=mbtoken]', MB_TOKEN);
  await page.fill('form[data-form=mbconnect] [name=mbproxy]', SCRIPT_URL);
  await submit(page, 'mbconnect');
  await page.waitForSelector('form[data-form=mbfetch]');
  await page.fill('form[data-form=mbfetch] [name=since]', '2026-10-01');
  await submit(page, 'mbfetch');
  await page.waitForSelector('[data-act=mb-apply]');
  const planText = flat(await page.locator('#view').innerText());
  check('moneybird-script: controlelijst via het script toont de aantallen', planText.includes('3 verkoopfacturen') && planText.includes('3 uitgaven') && planText.includes('5 bankregels') && planText.includes('3 contacten'), planText.slice(0, 600));
  check('moneybird-script: de browser stuurt alleen POST (geen voorafgaande controle)', methods.length > 5 && methods.every((m) => m === 'POST'), methods.join(','));
  check('moneybird-script: het token staat niet in een adres', addresses.every((a) => !a.includes(MB_TOKEN)) && script.posted.every((p) => !Object.keys(p.headers).some((k) => /authorization/i.test(k))));
  check('moneybird-script: het script geeft alleen leesaanroepen door aan Moneybird', script.upstream.length > 5 && script.upstream.every((u) => u.options.method === 'get' && u.address.startsWith('https://moneybird.com/api/v2/')));
  check('moneybird-script: token is na het ophalen vergeten', (await page.locator('form[data-form=mbfetch]').count()) === 0);
  check('moneybird-script: er is nog niets geboekt', (await stored(page)).entries.length === 0);
  await context.close();
}

// --- 5e. Bovenbalk, dashboard-widgets en de Bank-pagina met koppelen -------------------------------
{
  const { context, page } = await open();
  await page.fill('input[name=name]', 'Testbedrijf');
  await page.check('input[name=kor][value=yes]');
  await page.check('input[name=mod_uren]');
  await submit(page, 'welcome');

  // Seed bank lines, an expense and sales by editing the stored data (as an import would have made them).
  await page.evaluate(() => {
    const d = JSON.parse(localStorage.getItem('lumika.data'));
    const exp = (id, date, amount, party) => ({ id, type: 'exp', date, party, desc: '', amount, vatRate: 0, cat: 'Overig', bizPct: 100, receipt: false, createdAt: 1, x: {} });
    const inc = (id, date, amount, party) => ({ id, type: 'inc', date, party, desc: '', amount, vatRate: 0, number: '', status: 'open', paidDate: '', due: date, createdAt: 1, x: {} });
    d.entries.push(exp('e-hosting', '2026-11-03', 2500, 'Hosting BV'), exp('e-other', '2026-10-01', 999, 'Kantoor'), inc('s1', '2026-11-02', 4000, 'Klant A'), inc('s2', '2026-11-03', 6000, 'Klant B'));
    const line = (id, key, date, amount, name, desc) => ({ id, key, date, amount, name, desc, status: 'open', note: '', entryIds: [] });
    d.bankLines.push(line('l1', 'bank:1', '2026-11-04', -2500, 'Hosting BV', 'Factuur 55'), line('l2', 'bank:2', '2026-11-05', -1234, 'Testwinkel', 'Kantoorspullen'), line('l3', 'bank:3', '2026-11-06', 10000, 'Mollie', 'Uitbetaling'), line('l4', 'bank:4', '2026-11-07', -777, 'Pinautomaat', 'Opname'), line('l5', 'bank:5', '2026-11-08', 1500, 'Mark', 'Storting'));
    localStorage.setItem('lumika.data', JSON.stringify(d));
  });
  await page.reload();
  await page.waitForTimeout(150);

  // top bar
  const menu = flat(await page.locator('#nav').innerText());
  check('bovenbalk: hoofdmenu', ['Dashboard', 'Facturen', 'Kosten', 'Uren', 'Bank', 'Contacten'].every((t) => menu.includes(t)), menu);
  check('bovenbalk: Importeren is een eigen menu-item', await page.locator('#nav > a:has-text("Importeren")').count() === 1);
  check('bovenbalk: Importeren staat niet meer onder Bank', !(await page.locator('#nav details:has(summary:has-text("Bank")) .ddmenu').innerText({ timeout: 2000 }).catch(() => '')).includes('Importeren'));
  await page.click('#nav > a:has-text("Importeren")');
  await page.waitForTimeout(80);
  check('bovenbalk: Importeren opent de importpagina met Moneybird', (await page.locator('#view').innerText()).includes('Moneybird'));
  await page.goto(page.url().split('#')[0] + '#overzicht');
  await page.waitForTimeout(80);
  check('bovenbalk: bedrijfsnaam rechts', (await page.locator('#topright').innerText()).includes('Testbedrijf'));
  await page.click('#nav details:has-text("Facturen") summary');
  check('bovenbalk: Facturen bevat Verkopen', (await page.locator('#nav details[open] .ddmenu').innerText()).includes('Verkopen'));
  await page.click('#nav details[open] .ddmenu a:has-text("Verkopen")');
  await page.waitForTimeout(80);
  check('bovenbalk: Verkopen opent de verkooppagina', (await page.locator('#view h1').innerText()).includes('Verkopen'));
  eq('bovenbalk: menu sluit na kiezen', await page.locator('#nav details[open]').count(), 0);
  await page.click('#nav details:has-text("Bank") summary');
  await page.click('body', { position: { x: 5, y: 600 } });
  eq('bovenbalk: menu sluit bij klik ernaast', await page.locator('#nav details[open]').count(), 0);
  await page.click('#topright .bell summary');
  check('bovenbalk: bel toont meldingen', (await page.locator('#topright .ddmenu').innerText()).includes('niet gekoppeld'));
  await page.keyboard.press('Escape');

  // dashboard widgets
  await go(page, 'overzicht');
  check('dashboard: widgets aanwezig', (await page.locator('#view [data-widget]').count()) >= 8);
  check('dashboard: bedrijfsprofiel niet compleet', (await page.locator('#view [data-widget=profile]').innerText()).includes('KvK-nummer'));
  check('dashboard: uren-widget omdat de module aan staat', (await page.locator('#view [data-widget=hours]').count()) === 1);
  eq('dashboard: ritten-widget niet zonder module', await page.locator('#view [data-widget=trips]').count(), 0);
  check('dashboard: te koppelen telt open regels', flat(await page.locator('#view [data-widget=bankopen]').innerText()).includes('5'));
  await page.click('[data-act=widgets-toggle]');
  await page.uncheck('input[data-widget-toggle=quarters]');
  eq('dashboard: widget uitgezet', await page.locator('#view [data-widget=quarters]').count(), 0);
  await page.reload();
  await page.waitForTimeout(150);
  eq('dashboard: keuze blijft na herladen', await page.locator('#view [data-widget=quarters]').count(), 0);
  await page.click('[data-act=widgets-toggle]');
  await page.click('[data-act=widgets-default]');
  eq('dashboard: standaard zet alles terug', await page.locator('#view [data-widget=quarters]').count(), 1);

  // bank page
  await go(page, 'bank');
  eq('bank: vijf regels in de lijst', await page.locator('.txrow').count(), 5);
  await page.fill('[data-tx=q]', 'hosting');
  eq('bank: zoeken filtert terwijl je typt', await page.locator('.txrow').count(), 1);
  eq('bank: invoerveld houdt de focus', await page.evaluate(() => document.activeElement?.dataset?.tx), 'q');
  await page.fill('[data-tx=q]', '');
  await page.click('[data-act=tx-status][data-f=open]');
  eq('bank: filter niet gekoppeld', await page.locator('.txrow').count(), 5);
  await page.fill('[data-tx=min]', '20');
  await page.fill('[data-tx=max]', '30');
  eq('bank: bedragfilter', await page.locator('.txrow').count(), 1);
  await page.click('.txfilters ~ p [data-act=tx-reset], [data-act=tx-reset]');
  eq('bank: filters wissen', await page.locator('.txrow').count(), 5);

  // 1. link to an existing expense: the exact one is suggested
  await page.click('.txrow:has-text("Factuur 55") [data-act=tx-open]');
  check('koppelen: venster open', (await page.locator('.modal').innerText()).includes('Transactie koppelen'));
  const sugg = flat(await page.locator('.modal .suggest').innerText());
  check('koppelen: uitgave met precies dit bedrag wordt voorgesteld', sugg.includes('Hosting BV'), sugg);
  await page.click('.modal .suggest [data-act=tx-link-exp]');
  await page.waitForTimeout(80);
  eq('koppelen: venster dicht', await page.locator('.modal').count(), 0);
  check('koppelen: regel staat als gekoppeld', flat(await page.locator('.txrow:has-text("Factuur 55")').innerText()).includes('Gekoppeld'));
  let data = await stored(page);
  eq('koppelen: geen nieuwe uitgave gemaakt', data.entries.filter((e) => e.type === 'exp').length, 2);
  eq('koppelen: geen tweede keer te koppelen', (await page.locator('.txrow:has-text("Factuur 55") button').innerText()).trim(), 'Wijzig');

  // 2. a new expense from the bank amount
  await page.click('.txrow:has-text("Kantoorspullen") [data-act=tx-open]');
  await page.click('.modal [data-act=tx-newexp]');
  eq('koppelen: leverancier ingevuld vanuit de bank', await page.locator('.modal form[data-form=txexp] [name=party]').inputValue(), 'Testwinkel');
  await page.fill('.modal form[data-form=txexp] [name=desc]', 'Printpapier');
  await page.selectOption('.modal form[data-form=txexp] [name=cat]', { index: 1 });
  await page.click('.modal form[data-form=txexp] button[type=submit]');
  await page.waitForTimeout(100);
  data = await stored(page);
  const made = data.entries.find((e) => e.party === 'Testwinkel');
  check('koppelen: nieuwe uitgave heeft het bedrag van de bank', made?.amount === 1234 && made.date === '2026-11-05' && made.src === 'bank:2:exp', JSON.stringify(made));
  check('koppelen: regel verwijst naar de uitgave', data.bankLines.find((l) => l.id === 'l2').entryIds[0] === made.id);

  // 3. money in: sales, with the difference shown; nothing becomes revenue by itself
  await page.click('.txrow:has-text("Uitbetaling") [data-act=tx-open]');
  check('koppelen: bijschrijving heeft Verkoop, Btw en Overig', flat(await page.locator('.modal [role=tablist]').innerText()) === 'Verkoop Btw Overig');
  await page.check('.modal input[data-tx-sale="s1"]');
  await page.check('.modal input[data-tx-sale="s2"]');
  check('koppelen: verschil is nul bij 40 + 60', flat(await page.locator('.modal .sums').innerText()).includes('Verschil € 0,00'), flat(await page.locator('.modal .sums').innerText()));
  await page.click('.modal [data-act=tx-link-sales]');
  await page.waitForTimeout(100);
  data = await stored(page);
  eq('koppelen: omzet niet door de bank gemaakt', data.entries.filter((e) => e.type === 'inc').length, 2);
  check('koppelen: verkopen staan als betaald', data.entries.filter((e) => e.type === 'inc').every((e) => e.status === 'paid' && e.paidDate === '2026-11-06'));

  // 4. overig needs a reason
  await page.click('.txrow:has-text("Opname") [data-act=tx-open]');
  await page.click('.modal [data-act=tx-tab][data-t=other]');
  await page.click('.modal form[data-form=txother] button[type=submit]');
  check('koppelen: overig zonder reden geeft een melding', (await page.locator('.modal form[data-form=txother] .err:not([hidden])').innerText()).includes('waarom'));
  await page.fill('.modal form[data-form=txother] [name=note]', 'Overboeking tussen eigen rekeningen');
  await page.click('.modal form[data-form=txother] button[type=submit]');
  await page.waitForTimeout(100);
  check('koppelen: overig met reden bewaard', flat(await page.locator('.txrow:has-text("Opname")').innerText()).includes('Overboeking tussen eigen rekeningen'));

  // 5. private, then undo: the private booking disappears again
  await page.click('.txrow:has-text("Storting") [data-act=tx-open]');
  await page.click('.modal [data-act=tx-kind][data-k=private]');
  await page.click('.modal form[data-form=txprivate] button[type=submit]');
  await page.waitForTimeout(100);
  data = await stored(page);
  check('privé: privé-storting geboekt', data.entries.some((e) => e.type === 'prv' && e.dir === 'in' && e.amount === 1500));
  await page.click('.txrow:has-text("Storting") [data-act=tx-open]');
  await page.click('.modal [data-act=tx-unlink]');
  await page.waitForTimeout(100);
  data = await stored(page);
  check('privé: ongedaan maken verwijdert de privé-boeking', !data.entries.some((e) => e.type === 'prv') && data.bankLines.find((l) => l.id === 'l5').status === 'open');

  // deleting a linked expense frees its bank line
  await go(page, 'uitgaven');
  await page.click('#view tbody tr:has-text("Testwinkel") [data-act=del]');
  await page.click('#view tbody [data-act=del-yes]');
  await page.waitForTimeout(100);
  data = await stored(page);
  check('uitgave verwijderen maakt de bankregel weer vrij', data.bankLines.find((l) => l.id === 'l2').status === 'open' && data.bankLines.find((l) => l.id === 'l2').entryIds.length === 0);

  // Escape closes the window; a backup keeps the links
  await go(page, 'bank');
  await page.click('.txrow:has-text("Kantoorspullen") [data-act=tx-open]');
  await page.keyboard.press('Escape');
  eq('koppelen: Escape sluit het venster', await page.locator('.modal').count(), 0);
  await context.close();
}

// --- 5f. Telefoon: tabbalk met Bank, geen bovenmenu ----------------------------------------------
{
  const { context, page } = await open({ viewport: { width: 390, height: 844 } });
  await page.check('input[name=kor][value=yes]');
  await submit(page, 'welcome');
  eq('telefoon: hoofdmenu bovenaan verborgen', await page.locator('#nav').isVisible(), false);
  const tabs = flat(await page.locator('#tabbar').innerText());
  check('telefoon: tabbalk heeft Dashboard, Verkopen, Kosten en Bank', ['Dashboard', 'Verkopen', 'Kosten', 'Bank', 'Meer'].every((t) => tabs.includes(t)), tabs);
  await page.click('#tabbar a[href="#bank"]');
  await page.waitForTimeout(80);
  check('telefoon: Bank opent', (await page.locator('#view h1').innerText()).includes('Bank'));
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  check('telefoon: bank zonder horizontaal scrollen', overflow <= 1, String(overflow));
  await go(page, 'overzicht');
  const overflow2 = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  check('telefoon: dashboard zonder horizontaal scrollen', overflow2 <= 1, String(overflow2));
  await context.close();
}

// --- 5g. Rapporten: winst en verlies, balans, beginbalans, btw-betalingen, dashboardgroepen ---------
{
  const sale = (id, date, amount, extra = {}) => ({ id, type: 'inc', date, party: 'Klant', desc: 'Werk', amount, vatRate: 21, number: '', status: 'open', paidDate: '', due: '', createdAt: 1, x: {}, ...extra });
  const exp = (id, date, amount, cat) => ({ id, type: 'exp', date, party: 'Leverancier', desc: 'Kosten', amount, vatRate: 21, cat, bizPct: 100, receipt: true, createdAt: 1, x: {} });
  const seed = {
    schemaVersion: 7,
    setup: true,
    demo: false,
    company: { name: 'Testbedrijf', kvk: '', btw: '', kor: false, payDays: 14, autoNumber: true, reservePct: 0, lastBackup: 0, modules: {} },
    contacts: [],
    entries: [
      sale('s1', '2026-02-10', 1000_00, { status: 'paid', paidDate: '2026-02-20' }),
      sale('s2', '2026-05-05', 500_00),
      exp('e1', '2026-02-12', 121_00, 'Marketing'),
      exp('e2', '2026-05-20', 60_50, 'Software en abonnementen'),
      { id: 'p1', type: 'prv', date: '2026-03-01', party: '', desc: 'Storting', amount: 200_00, dir: 'in', natura: false, createdAt: 1, x: {} },
    ],
    recurring: [], bankLines: [{ id: 'bl1', key: 'bank:bd1', date: '2026-04-30', amount: -100_00, name: 'Belastingdienst', desc: 'Btw eerste kwartaal', status: 'open', note: '', entryIds: [] }], importRules: [], receipts: [], vatPayments: [], deleted: [], moduleData: {},
    opening: { date: '', bank: 0, fixedAssets: 0, otherReceivables: 0, vat: 0, debts: 0 },
  };
  const init = `if (!localStorage.getItem('lumika.data')) localStorage.setItem('lumika.data', ${JSON.stringify(JSON.stringify(seed))});`;
  const cellText = async (page, rowLabel, col) => flat(await page.locator('table.rep tbody tr', { hasText: rowLabel }).first().locator(`[data-c="${col}"]`).innerText());

  // wide screen
  {
    const { context, page } = await open({ init });
    check('rapporten: menu heeft Rapporten', flat(await page.locator('#nav').innerText()).includes('Rapporten'));
    await go(page, 'resultaat');
    eq('resultaat: titel', flat(await page.locator('#view h1').innerText()), 'Winst- en verliesrekening');
    eq('resultaat: omzet totaal', await cellText(page, 'Omzet', 't'), '1.500,00');
    eq('resultaat: kosten totaal', await cellText(page, 'Kosten', 't'), '150,00');
    eq('resultaat: resultaat totaal', await cellText(page, 'Resultaat', 't'), '1.350,00');
    eq('resultaat: februari omzet', await cellText(page, 'Omzet', '1'), '1.000,00');
    check('resultaat: kostensoorten staan eronder', (await page.locator('table.rep tbody tr.sub').count()) === 2);
    await page.click('[data-act=rep-toggle][data-id=costs]');
    eq('resultaat: kosten inklapbaar', await page.locator('table.rep tbody tr.sub').count(), 0);
    await page.click('[data-act=rep-kind][data-id=quarter]');
    eq('resultaat: kwartaal 1 omzet', await cellText(page, 'Omzet', '0'), '1.000,00');
    eq('resultaat: kwartaal 2 resultaat', await cellText(page, 'Resultaat', '1'), '450,00');
    await page.click('[data-act=rep-kind][data-id=year]');
    check('resultaat: jaarweergave heeft geen totaalkolom', (await page.locator('table.rep th[data-c=t]').count()) === 0);

    await go(page, 'balans');
    check('balans: melding zonder beginbalans', flat(await page.locator('#view .banner').innerText()).includes('beginbalans is nog niet ingevuld'));
    await page.click('[data-act=rep-kind][data-id=month]');
    eq('balans: activa eind december', await cellText(page, 'Activa', '11'), '1.833,50');
    eq('balans: passiva eind december', await cellText(page, 'Passiva', '11'), '1.833,50');
    eq('balans: liquide middelen', await cellText(page, 'Liquide middelen', '11'), '1.228,50');
    eq('balans: debiteuren', await cellText(page, 'Debiteuren', '11'), '605,00');
    eq('balans: te betalen btw', await cellText(page, 'Te betalen btw', '11'), '283,50');
    eq('balans: eigen vermogen', await cellText(page, 'Eigen vermogen', '11'), '1.550,00');

    // beginbalans: bad input, then valid
    await go(page, 'beginbalans');
    await page.fill('form[data-form=opening] [name=bank]', '1000');
    await submit(page, 'opening');
    check('beginbalans: bedrag zonder datum geeft melding', (await page.locator('form[data-form=opening] .err').innerText()).includes('datum'));
    await page.fill('form[data-form=opening] [name=date]', '2025-12-31');
    await page.fill('form[data-form=opening] [name=bank]', '1.000,00');
    await page.fill('form[data-form=opening] [name=debts]', '400');
    await submit(page, 'opening');
    let data = await stored(page);
    check('beginbalans: opgeslagen in centen', data.opening.date === '2025-12-31' && data.opening.bank === 100000 && data.opening.debts === 40000, JSON.stringify(data.opening));
    check('beginbalans: eigen vermogen bij de start getoond', flat(await page.locator('#view .sumline').first().innerText()).includes('€ 600,00'));

    // btw payment
    await page.fill('form[data-form=vatpay] [name=date]', '2026-04-30');
    await page.fill('form[data-form=vatpay] [name=amount]', '100,00');
    await page.fill('form[data-form=vatpay] [name=note]', 'Btw Q1 <b>x</b>');
    await submit(page, 'vatpay');
    data = await stored(page);
    check('btw-betaling opgeslagen', data.vatPayments.length === 1 && data.vatPayments[0].amount === 10000);
    check('btw-betaling: tekst wordt ge-escaped', !(await page.locator('#view table b').count()));
    await go(page, 'balans');
    check('balans: geen melding meer', (await page.locator('#view .banner').count()) === 0);
    eq('balans na beginbalans: liquide middelen', await cellText(page, 'Liquide middelen', '11'), '2.128,50');
    eq('balans: te betalen btw na betaling', await cellText(page, 'Te betalen btw', '11'), '183,50');
    eq('balans: activa = passiva', await cellText(page, 'Activa', '11'), await cellText(page, 'Passiva', '11'));
    await page.click('[data-act=rep-toggle][data-id=equity]');
    eq('balans: vermogen bij de start', await cellText(page, 'Vermogen bij de start', '11'), '600,00');
    await go(page, 'beginbalans');
    await page.click('table [data-act=del]');
    await page.click('table [data-act=del-yes]');
    eq('btw-betaling verwijderd', (await stored(page)).vatPayments.length, 0);

    // btw payment made from a bank line
    await go(page, 'bank');
    await page.click('.txrow:has-text("Belastingdienst") [data-act=tx-open]');
    await page.click('.modal [data-act=tx-tab][data-t=vat]');
    await page.click('.modal form[data-form=txvat] button[type=submit]');
    data = await stored(page);
    check('bank: btw-betaling vastgelegd met koppeling naar de regel', data.vatPayments.length === 1 && data.vatPayments[0].lineId === 'bl1' && data.vatPayments[0].amount === 10000, JSON.stringify(data.vatPayments));
    check('bank: regel is uitgelegd als btw', data.bankLines[0].status === 'other' && data.bankLines[0].note === 'Btw-betaling');
    check('bank: status toont Btw', flat(await page.locator('.txrow:has-text("Belastingdienst")').innerText()).includes('Btw'));
    await go(page, 'balans');
    eq('balans: btw na betaling vanuit de bank', await cellText(page, 'Te betalen btw', '11'), '183,50');
    await go(page, 'beginbalans');
    await page.click('table [data-act=del]');
    await page.click('table [data-act=del-yes]');
    data = await stored(page);
    check('bank: btw-betaling verwijderen opent de regel weer', data.vatPayments.length === 0 && data.bankLines[0].status === 'open' && data.bankLines[0].note === '');

    // an expense that is still to pay becomes a creditor
    await go(page, 'uitgaven');
    await page.fill('form[data-form=exp] [name=party]', 'Drukkerij');
    await page.fill('form[data-form=exp] [name=amount]', '242');
    await page.fill('form[data-form=exp] [name=date]', '2026-06-01');
    await page.check('form[data-form=exp] [name=unpaid]');
    await submit(page, 'exp');
    data = await stored(page);
    check('uitgave: nog te betalen opgeslagen', data.entries.find((e) => e.party === 'Drukkerij')?.status === 'open');
    check('uitgave: tag Nog te betalen zichtbaar', (await page.locator('#view [data-act=exp-paid]').count()) === 1);
    await go(page, 'balans');
    eq('balans: crediteuren', await cellText(page, 'Crediteuren', '11'), '242,00');
    eq('balans: activa = passiva met crediteur', await cellText(page, 'Activa', '11'), await cellText(page, 'Passiva', '11'));
    await go(page, 'uitgaven');
    await page.click('#view [data-act=exp-paid]');
    data = await stored(page);
    const paidExp = data.entries.find((e) => e.party === 'Drukkerij');
    check('uitgave: markeren als betaald', paidExp.status === undefined && /^\d{4}-\d{2}-\d{2}$/.test(paidExp.paidDate));
    await go(page, 'balans');
    eq('balans: crediteur blijft staan tot de betaaldatum (juni)', await cellText(page, 'Crediteuren', '5'), '242,00');

    // export and print
    await go(page, 'resultaat');
    const [csvDl] = await Promise.all([page.waitForEvent('download'), page.click('[data-act=rep-csv]')]);
    const repPath = join(tmp, 'resultaat.csv');
    await csvDl.saveAs(repPath);
    const repCsv = readFileSync(repPath, 'utf8');
    check('rapport-csv: BOM, kop met periodes en totaal', repCsv.startsWith('﻿Winst- en verliesrekening;jan 2026;') && repCsv.split('\r\n')[0].endsWith(';Totaal'), repCsv.split('\r\n')[0]);
    check('rapport-csv: omzetregel met decimale komma', /\r\nOmzet;.*1000,00/.test(repCsv));
    check('rapport-csv: kostensoorten ingesprongen', repCsv.includes('\r\n  Marketing;'));
    await go(page, 'balans');
    const [balDl] = await Promise.all([page.waitForEvent('download'), page.click('[data-act=rep-csv]')]);
    await balDl.saveAs(join(tmp, 'balans.csv'));
    check('balans-csv heeft Activa en Passiva', /\r\nActiva;/.test(readFileSync(join(tmp, 'balans.csv'), 'utf8')) && /\r\nPassiva;/.test(readFileSync(join(tmp, 'balans.csv'), 'utf8')));
    check('afdrukknop aanwezig', (await page.locator('[data-act=rep-print]').count()) === 1);

    // vlottende activa and nested groups (7.2)
    await go(page, 'balans');
    eq('balans: vlottende activa = activa zonder vaste activa', await cellText(page, 'Vlottende activa', '11'), await cellText(page, 'Activa', '11'));
    check('balans: geen vaste activa zonder bedrag', (await page.locator('table.rep tbody tr', { hasText: 'Vaste activa' }).count()) === 0);
    await page.click('[data-act=rep-toggle][data-id=current]');
    eq('balans: vlottende activa inklappen verbergt liquide middelen', await page.locator('table.rep tbody tr', { hasText: 'Liquide middelen' }).count(), 0);
    await page.click('[data-act=rep-toggle][data-id=current]');
    await page.click('[data-act=rep-toggle][data-id=assets]');
    eq('balans: activa inklappen verbergt alles eronder', await page.locator('table.rep tbody tr', { hasText: /Vlottende activa|Liquide middelen|Debiteuren/ }).count(), 0);
    await page.click('[data-act=rep-toggle][data-id=assets]');
    check('balans: activa weer open', (await page.locator('table.rep tbody tr', { hasText: 'Liquide middelen' }).count()) === 1);
    const nestedCsv = await (async () => {
      const [dl] = await Promise.all([page.waitForEvent('download'), page.click('[data-act=rep-csv]')]);
      await dl.saveAs(join(tmp, 'balans2.csv'));
      return readFileSync(join(tmp, 'balans2.csv'), 'utf8');
    })();
    check('balans-csv: liquide middelen twee niveaus ingesprongen', nestedCsv.includes('\r\n    Liquide middelen;'));
    check('rapport: geen vergelijking zonder boekingen vorig jaar', (await page.locator('[data-act=rep-compare]').count()) === 0);

    // balance tile on the dashboard
    await go(page, 'overzicht');
    const tile = flat(await page.locator('[data-widget=balance]').innerText()).toLowerCase(); // labels are shown in capitals by the style
    check('dashboard: balanstegel met liquide middelen en eigen vermogen', tile.includes('liquide middelen') && tile.includes('eigen vermogen'), tile);
    check('dashboard: balanstegel linkt naar de balans', (await page.locator('[data-widget=balance] a[href="#balans"]').count()) === 1);
    await context.close();
  }

  // comparison with last year, and no balance tile without an opening balance
  {
    const earlier = { ...seed, entries: [...seed.entries, sale('s0', '2025-03-05', 800_00, { status: 'paid', paidDate: '2025-03-10' })] };
    const initEarlier = `if (!localStorage.getItem('lumika.data')) localStorage.setItem('lumika.data', ${JSON.stringify(JSON.stringify({ ...earlier, opening: { date: '2025-01-01', bank: 0, fixedAssets: 0, otherReceivables: 0, vat: 0, debts: 0 } }))});`;
    const { context, page } = await open({ init: initEarlier });
    await go(page, 'resultaat');
    check('vergelijking: knop met vorig jaar', flat(await page.locator('[data-act=rep-compare]').innerText()) === 'Vergelijk met 2025');
    eq('vergelijking: standaard uit', await page.locator('table.rep tbody tr', { hasText: 'Omzet 2025' }).count(), 0);
    await page.click('[data-act=rep-compare]');
    eq('vergelijking: omzet maart 2025', await cellText(page, 'Omzet 2025', '2'), '800,00');
    eq('vergelijking: omzet maart 2026 blijft apart', await cellText(page, 'Omzet', '2'), '0,00');
    eq('vergelijking: resultaat 2025 totaal', await cellText(page, 'Resultaat 2025', 't'), '800,00');
    await page.click('[data-act=rep-kind][data-id=year]');
    eq('vergelijking: niet bij jaarweergave', await page.locator('[data-act=rep-compare]').count(), 0);
    await page.click('[data-act=rep-kind][data-id=month]');
    await go(page, 'balans');
    check('vergelijking: balans toont liquide middelen en eigen vermogen vorig jaar', (await page.locator('table.rep tbody tr', { hasText: 'Eigen vermogen 2025' }).count()) === 1 && (await page.locator('table.rep tbody tr', { hasText: 'Liquide middelen 2025' }).count()) === 1);
    eq('vergelijking: liquide middelen eind maart 2025', await cellText(page, 'Liquide middelen 2025', '2'), '968,00');
    await context.close();
  }
  {
    const { context, page } = await open({ init });
    await go(page, 'overzicht');
    eq('dashboard: geen balanstegel zonder beginbalans', await page.locator('[data-widget=balance]').count(), 0);
    await context.close();
  }

  // phone
  {
    const { context, page } = await open({ viewport: { width: 390, height: 844 }, init });
    await go(page, 'resultaat');
    eq('telefoon: resultaat toont een periode', await page.locator('table.rep tbody tr').first().locator('td:visible').count(), 1);
    check('telefoon: periodekeuze zichtbaar', await page.locator('.repsel').isVisible());
    await page.click('.repsel [data-act=rep-sel][data-id="1"]');
    eq('telefoon: gekozen periode (februari) omzet', flat(await page.locator('table.rep tbody tr', { hasText: 'Omzet' }).first().locator('td:visible').innerText()), '1.000,00');
    eq('telefoon: resultatenrekening zonder horizontaal scrollen', await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth) <= 1, true);
    await go(page, 'balans');
    eq('telefoon: balans toont een periode', await page.locator('table.rep tbody tr').first().locator('td:visible').count(), 1);
    eq('telefoon: balans zonder horizontaal scrollen', await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth) <= 1, true);
    await page.click('#tabbar [data-act=sheet-more]');
    const more = flat(await page.locator('#sheet').innerText());
    check('telefoon: Meer bevat de rapporten', ['Winst en verlies', 'Balans', 'Beginbalans en btw'].every((t) => more.includes(t)), more);
    await page.click('.sheet-back', { position: { x: 5, y: 5 } });

    await go(page, 'overzicht');
    const groups = await page.locator('.dgroup .dghead').allInnerTexts();
    eq('dashboard: groepen in volgorde', groups.map(flat).join('|'), 'Nu|Geld en belasting|Bank en bonnen|Details');
    check('dashboard: resultaattegel met link naar het rapport', (await page.locator('[data-widget=result] a[href="#resultaat"]').count()) === 1);
    check('dashboard: Details staat standaard dicht', !(await page.locator('.dgroup[data-group=details] .dgbody').isVisible()));
    await page.click('.dghead[data-id=details]');
    check('dashboard: Details gaat open', await page.locator('.dgroup[data-group=details] .dgbody').isVisible());
    await page.click('.dghead[data-id=now]');
    check('dashboard: Nu gaat dicht', !(await page.locator('.dgroup[data-group=now] .dgbody').isVisible()));
    await page.reload();
    check('dashboard: keuze blijft na verversen', !(await page.locator('.dgroup[data-group=now] .dgbody').isVisible()) && (await page.locator('.dgroup[data-group=details] .dgbody').isVisible()));
    eq('telefoon: dashboard zonder horizontaal scrollen', await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth) <= 1, true);
    await context.close();
  }
}

// --- 5h. Facturen: maken, bekijken, PDF, wijzigen, nummering, KOR -----------------------------------
{
  const company = { name: 'Testbedrijf', kvk: '12345678', btw: 'NL000000000B01', street: 'Teststraat 1', city: '1234 AB Teststad', email: 'info@example.com', iban: 'NL00TEST0000000000', invoiceNote: 'Bedankt voor je opdracht', kor: false, payDays: 14, autoNumber: true, reservePct: 0, lastBackup: 0, modules: {} };
  const seed = { schemaVersion: 9, setup: true, demo: false, company, contacts: [], entries: [], recurring: [], bankLines: [], importRules: [], receipts: [], vatPayments: [], deleted: [], moduleData: {}, opening: { date: '', bank: 0, fixedAssets: 0, otherReceivables: 0, vat: 0, debts: 0 } };
  const initFor = (data) => `if (!localStorage.getItem('lumika.data')) localStorage.setItem('lumika.data', ${JSON.stringify(JSON.stringify(data))});`;
  const fillLine = async (page, index, desc, qty, unit) => {
    const row = page.locator('[data-line]').nth(index);
    await row.locator('[name=line_desc]').fill(desc);
    await row.locator('[name=line_qty]').fill(qty);
    await row.locator('[name=line_unit]').fill(unit);
  };

  {
    const { context, page } = await open({ init: initFor(seed) });
    check('factuur: menu Facturen bevat Nieuwe factuur', flat(await page.locator('#nav').innerText()).includes('Facturen'));
    await go(page, 'factuur');
    check('factuur: formulier met een lege regel', (await page.locator('[data-line]').count()) === 1);
    check('factuur: geen waarschuwing als bedrijfsgegevens compleet zijn', (await page.locator('#view .banner.warn').count()) === 0);
    await page.fill('[name=party]', 'Klant BV');
    await page.fill('[name=buyerAddress]', 'Klantweg 22');
    await page.fill('[name=buyerCity]', '4321 BA Plaats');
    await page.fill('[name=buyerEmail]', 'klant@example.com');
    await page.fill('[name=date]', '2026-11-05');
    await fillLine(page, 0, 'Advies', '2,5', '100,00');
    await page.locator('[data-line]').nth(0).locator('[name=line_date]').fill('2026-11-03');
    await page.fill('[name=ref]', 'Order 42');
    await page.click('[data-act=inv-line-add]');
    check('factuur: regel toevoegen', (await page.locator('[data-line]').count()) === 2);
    await fillLine(page, 1, 'Reiskosten', '1', '12,50');
    check('factuur: totaal onder het formulier', flat(await page.locator('.preview').innerText()).includes('262,50') && flat(await page.locator('.preview').innerText()).includes('317,63'), flat(await page.locator('.preview').innerText()));

    // an incomplete row and a bad quantity are refused
    await page.click('[data-act=inv-line-add]');
    await page.locator('[data-line]').nth(2).locator('[name=line_unit]').fill('5,00');
    await submit(page, 'invoice');
    check('factuur: regel zonder omschrijving geeft een fout', flat(await page.locator('.err').innerText()).includes('Regel 3'), flat(await page.locator('.err').innerText()));
    await page.locator('[data-line]').nth(2).locator('[name=line_desc]').fill('Extra');
    await page.locator('[data-line]').nth(2).locator('[name=line_qty]').fill('abc');
    await submit(page, 'invoice');
    check('factuur: slecht aantal geeft een fout', flat(await page.locator('.err').innerText()).includes('aantal'));
    await page.click('[data-line]:nth-of-type(3) [data-act=inv-line-del]');
    check('factuur: regel weghalen', (await page.locator('[data-line]').count()) === 2);

    await submit(page, 'invoice');
    await page.waitForTimeout(150);
    let data = await stored(page);
    const inv = data.entries[0];
    check('factuur: opgeslagen als verkoop met regels', data.entries.length === 1 && inv.type === 'inc' && inv.amount === 262_50 && inv.invoice.lines.length === 2 && inv.number === '2026-0001', JSON.stringify(inv));
    check('factuur: klant en adres onthouden bij contacten', data.contacts.length === 1 && data.contacts[0].address === 'Klantweg 22' && data.contacts[0].email === 'klant@example.com', JSON.stringify(data.contacts));
    eq('factuur: na opslaan open de factuur', await page.evaluate(() => location.hash), `#factuurweergave/${inv.id}`);
    const sheetText = flat(await page.locator('.invsheet').innerText());
    check('factuur: toont nummer, klant, regels en totalen', ['2026-0001', 'Klant BV', 'Advies', 'Reiskosten', '262,50', '55,13', '317,63', 'Testbedrijf', 'KVK: 12345678', 'Bank: NL00 TEST 0000 0000 00', '2,5 x', 'Subtotaal', '21% btw', 'Kenmerk: Order 42', 'Datum: 3 november 2026'].every((t) => sheetText.includes(t)), sheetText);
    check('factuur: betaalverzoek en eigen tekst', sheetText.includes('het bovenstaande bedrag van € 317,63 vóór 19 nov 2026 te voldoen op onze bankrekening NL00 TEST 0000 0000 00 onder vermelding van de omschrijving RF31 2026 0001') && sheetText.includes('Bedankt voor je opdracht'));
    check('factuur: kenmerk en datum per regel bewaard', data.entries[0].invoice.ref === 'Order 42' && data.entries[0].invoice.lines[0].date === '2026-11-03' && data.entries[0].invoice.lines[1].date === undefined, JSON.stringify(data.entries[0].invoice));

    // the pdf
    const [pdf] = await Promise.all([page.waitForEvent('download'), page.click('[data-act=inv-pdf]')]);
    eq('factuur: pdf-bestandsnaam', pdf.suggestedFilename(), 'factuur-2026-0001.pdf');
    await pdf.saveAs(join(tmp, 'factuur.pdf'));
    const pdfBytes = readFileSync(join(tmp, 'factuur.pdf'));
    check('factuur: pdf heeft kop en einde', pdfBytes.subarray(0, 8).toString('latin1') === '%PDF-1.4' && pdfBytes.subarray(-6).toString('latin1') === '%%EOF\n');
    check('factuur: afdrukknop aanwezig', (await page.locator('[data-act=inv-print]').count()) === 1);

    // the same sale in the lists and reports, counted once
    await go(page, 'verkoop');
    check('verkopen: factuurregel met nummer en knop Factuur', flat(await page.locator('#view tbody tr').first().innerText()).includes('2026-0001') && (await page.locator('#view tbody tr a[href^="#factuurweergave/"]').count()) === 1);
    await go(page, 'resultaat');
    eq('rapport: omzet telt de factuur eenmaal', flat(await page.locator('table.rep tbody tr', { hasText: 'Omzet' }).first().locator('[data-c="t"]').innerText()), '262,50');

    // changing the invoice from the sales list opens the invoice form
    await go(page, 'verkoop');
    await page.click('#view tbody tr [data-act=edit]');
    eq('factuur: Wijzig opent het factuurformulier', await page.evaluate(() => location.hash), `#factuur/${inv.id}`);
    await page.waitForSelector('[data-line]');
    eq('factuur: formulier toont de bewaarde regels', await page.locator('[data-line]').count(), 2);
    await fillLine(page, 1, 'Reiskosten', '2', '12,50');
    await submit(page, 'invoice');
    await page.waitForTimeout(150);
    data = await stored(page);
    check('factuur: wijzigen houdt nummer en id en past het bedrag aan', data.entries.length === 1 && data.entries[0].id === inv.id && data.entries[0].number === '2026-0001' && data.entries[0].amount === 275_00, JSON.stringify(data.entries[0]));

    // a second invoice gets the next number; a used number is refused
    await go(page, 'factuur');
    await page.fill('[name=party]', 'Klant BV');
    check('factuur: bekende klant vult het adres in', (await page.inputValue('[name=buyerAddress]')) === 'Klantweg 22' || (await page.evaluate(() => { document.querySelector('[name=party]').dispatchEvent(new Event('change', { bubbles: true })); return document.querySelector('[name=buyerAddress]').value; })) === 'Klantweg 22');
    await fillLine(page, 0, 'Onderhoud', '1', '50,00');
    await page.fill('[name=number]', '2026-0001');
    await submit(page, 'invoice');
    check('factuur: bestaand nummer wordt geweigerd', flat(await page.locator('.err').innerText()).includes('al gebruikt'));
    await page.fill('[name=number]', '');
    await submit(page, 'invoice');
    await page.waitForTimeout(150);
    data = await stored(page);
    check('factuur: tweede factuur krijgt het volgende nummer', data.entries.length === 2 && data.entries[1].number === '2026-0002', data.entries.map((e) => e.number).join());

    // mark paid from the invoice
    await page.click('[data-act=paid]');
    data = await stored(page);
    check('factuur: markeren als betaald', data.entries[1].status === 'paid');
    check('factuur: betaald staat op de factuur', flat(await page.locator('.invsheet').innerText()).includes('Deze factuur is betaald'));

    // deleting an invoice removes it from the data
    await go(page, 'verkoop');
    await page.click('#view tbody tr:nth-child(1) [data-act=del]');
    await page.click('#view tbody tr [data-act=del-yes]');
    data = await stored(page);
    eq('factuur: verwijderen', data.entries.length, 1);
    await go(page, 'factuurweergave/bestaatniet');
    check('factuur: onbekende factuur toont een melding', flat(await page.locator('#view').innerText()).includes('bestaat niet'));
    check('factuur: geen scriptfouten', pageErrors.length === 0, pageErrors.join(' | '));
    await context.close();
  }

  // incomplete company details give a warning; under the KOR there is no btw and the statement is shown
  {
    const kor = { ...seed, company: { ...company, name: '', street: '', city: '', kvk: '', btw: '', kor: true } };
    const { context, page } = await open({ init: initFor(kor) });
    await go(page, 'factuur');
    const warning = flat(await page.locator('#view .banner.warn').innerText());
    check('factuur: waarschuwing met wat ontbreekt', warning.includes('bedrijfsnaam') && warning.includes('adres') && warning.includes('KvK-nummer') && !warning.includes('btw-nummer'), warning);
    eq('factuur: geen btw-keuze onder de KOR', await page.locator('[name=vatRate]').count(), 0);
    await page.fill('[name=party]', 'Klant');
    await page.fill('[name=date]', '2026-11-05');
    await fillLine(page, 0, 'Werk', '1', '100,00');
    await submit(page, 'invoice');
    await page.waitForTimeout(150);
    const data = await stored(page);
    check('factuur KOR: zonder btw opgeslagen', data.entries[0].vatRate === 0 && data.entries[0].amount === 100_00);
    const text = flat(await page.locator('.invsheet').innerText());
    check('factuur KOR: vermelding van de regeling, geen btw-regel', text.includes('kleineondernemersregeling') && !text.includes('Totaal excl. btw'), text);
    await context.close();
  }

  // phone: the form fits and the add sheet offers an invoice
  {
    const { context, page } = await open({ viewport: { width: 390, height: 844 }, init: initFor(seed) });
    await go(page, 'factuur');
    eq('factuur telefoon: zonder horizontaal scrollen', (await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)) <= 1, true);
    await page.click('.fab, [data-act=sheet-add]');
    check('factuur telefoon: toevoegmenu heeft Factuur maken', flat(await page.locator('#sheet').innerText()).includes('Factuur maken'));
    await context.close();
  }

  // settings keep the new company details
  {
    const { context, page } = await open({ init: initFor(seed) });
    await go(page, 'instellingen');
    await page.fill('form[data-form=settings] [name=street]', 'Nieuwe straat 5');
    await page.fill('form[data-form=settings] [name=iban]', 'nl00 test 0000 0000 01');
    await page.click('form[data-form=settings] button[type=submit]');
    await page.waitForTimeout(100);
    const data = await stored(page);
    check('instellingen: adres en IBAN bewaard, IBAN zonder spaties in hoofdletters', data.company.street === 'Nieuwe straat 5' && data.company.iban === 'NL00TEST0000000001', JSON.stringify(data.company));
    await page.fill('form[data-form=settings] [name=iban]', 'geen iban');
    await page.click('form[data-form=settings] button[type=submit]');
    check('instellingen: ongeldig IBAN wordt geweigerd', flat(await page.locator('form[data-form=settings] .err').innerText()).includes('IBAN'));
    await context.close();
  }
}

// --- 5i. Factuur mailen via Gmail (nagebootste Google en Gmail) ------------------------------------
{
  const company = { name: 'Testbedrijf', kvk: '12345678', btw: 'NL000000000B01', street: 'Teststraat 1', city: '1234 AB Teststad', email: 'info@example.com', iban: 'NL00TEST0000000000', invoiceNote: '', kor: false, payDays: 14, autoNumber: true, reservePct: 0, lastBackup: 0, modules: {} };
  const seed = { schemaVersion: 9, setup: true, demo: false, company, contacts: [], entries: [], recurring: [], bankLines: [], importRules: [], receipts: [], vatPayments: [], deleted: [], moduleData: {}, opening: { date: '', bank: 0, fixedAssets: 0, otherReceivables: 0, vat: 0, debts: 0 } };
  const initFor = (data) => `if (!localStorage.getItem('lumika.data')) localStorage.setItem('lumika.data', ${JSON.stringify(JSON.stringify(data))});`;

  /** Made-up Google sign-in (grants `grant`) and a made-up Gmail that answers with `gmail.reply`. Nothing leaves the machine. */
  async function wireGmail(context, grant) {
    const gmail = { requests: [], reply: { status: 200, body: { id: 'm1', threadId: 't1' } }, logins: 0 };
    await context.route('https://accounts.google.com/gsi/client', (route) =>
      route.fulfill({
        contentType: 'text/javascript',
        body: `window.google = { accounts: { oauth2: { initTokenClient: (cfg) => ({ requestAccessToken: () => { window.__logins = (window.__logins || 0) + 1; setTimeout(() => cfg.callback({ access_token: 'mail-token', expires_in: 3600, scope: ${JSON.stringify(grant)} === 'ok' ? cfg.scope : 'openid' }), 20); } }) } } };`,
      }));
    await context.route('https://gmail.googleapis.com/**', (route) => {
      const request = route.request();
      gmail.requests.push({ url: request.url(), method: request.method(), auth: request.headers().authorization, body: request.postData() });
      return route.fulfill({ status: gmail.reply.status, contentType: 'application/json', body: JSON.stringify(gmail.reply.body) });
    });
    return gmail;
  }
  const decode = (raw) => {
    const text = Buffer.from(raw, 'base64url').toString('latin1');
    const boundary = /boundary="([^"]+)"/.exec(text)[1];
    const parts = text.split(`--${boundary}`).slice(1, -1).map((part) => part.replace(/^\r\n/, ''));
    const body64 = (part) => part.split('\r\n\r\n')[1].replace(/\s+/g, '');
    return {
      headers: text.split('\r\n\r\n')[0],
      text: Buffer.from(body64(parts[0]), 'base64').toString('utf8'),
      pdf: Buffer.from(body64(parts[1]), 'base64'),
      pdfHeaders: parts[1].split('\r\n\r\n')[0],
    };
  };
  const makeInvoice = async (page) => {
    await go(page, 'factuur');
    await page.fill('[name=party]', 'Klant BV');
    await page.fill('[name=buyerEmail]', 'klant@example.com');
    await page.fill('[name=date]', '2026-11-05');
    const row = page.locator('[data-line]').first();
    await row.locator('[name=line_desc]').fill('Advies');
    await row.locator('[name=line_unit]').fill('100,00');
    await submit(page, 'invoice');
    await page.waitForTimeout(150);
  };

  // sending: permission is asked on the first send, the message carries the PDF, the invoice is marked as sent
  {
    const { context, page } = await open({ init: initFor(seed) });
    const gmail = await wireGmail(context, 'ok');
    await makeInvoice(page);
    check('mailen: knop Mailen op de factuur', (await page.locator('[data-act=inv-mail]').count()) === 1);
    check('mailen: nog niet verstuurd, geen verzenddatum', (await page.locator('#view').innerText()).includes('Gemaild op') === false);
    await page.click('[data-act=inv-mail]');
    await page.waitForSelector('[data-mail=to]');
    eq('mailen: adres van de klant is ingevuld', await page.inputValue('[data-mail=to]'), 'klant@example.com');
    eq('mailen: onderwerp met nummer en bedrijf', await page.inputValue('[data-mail=subject]'), 'Factuur 2026-0001 van Testbedrijf');
    const body = await page.inputValue('[data-mail=body]');
    check('mailen: standaardtekst noemt klant, nummer en bedrag', body.includes('Beste Klant BV,') && body.includes('2026-0001') && body.includes('121,00'), body);

    // a wrong address is refused before anything is sent or asked
    await page.fill('[data-mail=to]', 'geen-adres');
    await page.click('[data-act=mail-send]');
    check('mailen: ongeldig adres geeft een fout', flat(await page.locator('.modal .err').innerText()).includes('e-mailadres'));
    check('mailen: ongeldig adres: niets verstuurd en geen toestemming gevraagd', gmail.requests.length === 0 && (await page.evaluate(() => window.__logins ?? 0)) === 0);
    await page.fill('[data-mail=to]', 'a@example.com, b@example.com');
    await page.click('[data-act=mail-send]');
    check('mailen: twee adressen worden geweigerd', gmail.requests.length === 0 && (await page.locator('.modal .err').count()) === 1);

    await page.fill('[data-mail=to]', 'klant@example.com');
    await page.fill('[data-mail=subject]', 'Factuur voor café');
    await page.fill('[data-mail=body]', 'Hallo,\n\nzie de bijlage €.');
    await page.click('[data-act=mail-send]');
    await page.waitForSelector('.modal', { state: 'detached' });
    eq('mailen: toestemming een keer gevraagd', await page.evaluate(() => window.__logins), 1);
    eq('mailen: een bericht naar Gmail', gmail.requests.length, 1);
    const sent = gmail.requests[0];
    check('mailen: POST naar de send-aanroep met het token', sent.method === 'POST' && sent.url === 'https://gmail.googleapis.com/gmail/v1/users/me/messages/send' && sent.auth === 'Bearer mail-token', `${sent.method} ${sent.url} ${sent.auth}`);
    const message = decode(JSON.parse(sent.body).raw);
    check('mailen: aan de klant', /^To: klant@example.com$/m.test(message.headers), message.headers);
    check('mailen: onderwerp met accent is gecodeerd', /^Subject: =\?UTF-8\?B\?/m.test(message.headers) && Buffer.from(/=\?UTF-8\?B\?([^?]+)\?=/.exec(message.headers)[1], 'base64').toString('utf8') === 'Factuur voor café', message.headers);
    eq('mailen: tekst van het bericht', message.text, 'Hallo,\r\n\r\nzie de bijlage €.');
    check('mailen: bijlage is de factuur-PDF', message.pdf.subarray(0, 5).toString() === '%PDF-' && message.pdfHeaders.includes('filename="factuur-2026-0001.pdf"'), message.pdfHeaders);
    check('mailen: PDF bevat het factuurnummer', message.pdf.toString('latin1').toLowerCase().includes('323032362d30303031'));
    check('mailen: melding na versturen', flat(await page.locator('#toast').innerText()).includes('klant@example.com'));
    const data = await stored(page);
    check('mailen: verzenddatum bewaard op de factuur', Number.isInteger(data.entries[0].invoice.sentAt) && data.entries[0].invoice.sentAt > 0);
    check('mailen: factuur toont Gemaild op', flat(await page.locator('#view').innerText()).includes('Gemaild op 8 nov 2026'), flat(await page.locator('#view').innerText()).slice(0, 300));

    // a second send reuses the permission (no new pop-up) and says it was already sent
    await page.click('[data-act=inv-mail]');
    check('mailen: tweede keer meldt dat de factuur al is verstuurd', flat(await page.locator('.modal').innerText()).includes('al verstuurd'));
    await page.click('[data-act=mail-send]');
    await page.waitForSelector('.modal', { state: 'detached' });
    eq('mailen: tweede keer geen nieuwe toestemming', await page.evaluate(() => window.__logins), 1);
    eq('mailen: tweede bericht verstuurd', gmail.requests.length, 2);
    await context.close();
  }

  // Gmail refuses: the invoice is not marked as sent and the window stays with a clear message
  {
    const { context, page } = await open({ init: initFor(seed) });
    const gmail = await wireGmail(context, 'ok');
    gmail.reply = { status: 403, body: { error: { code: 403, message: 'Gmail API has not been used in project 1 before or it is disabled.', status: 'PERMISSION_DENIED', errors: [{ reason: 'accessNotConfigured' }] } } };
    await makeInvoice(page);
    await page.click('[data-act=inv-mail]');
    await page.click('[data-act=mail-send]');
    await page.waitForSelector('.modal .err');
    check('mailen: Gmail API uit geeft een duidelijke melding', flat(await page.locator('.modal .err').innerText()).includes('Gmail API staat nog niet aan'));
    check('mailen: venster blijft open en knop is weer bruikbaar', (await page.locator('[data-act=mail-send]:not([disabled])').count()) === 1);
    check('mailen: bij een fout geen verzenddatum', (await stored(page)).entries[0].invoice.sentAt === undefined);
    await page.keyboard.press('Escape');
    check('mailen: Escape sluit het venster', (await page.locator('.modal').count()) === 0);
    await context.close();
  }

  // the person did not give the permission: nothing is sent
  {
    const { context, page } = await open({ init: initFor(seed) });
    const gmail = await wireGmail(context, 'none');
    await makeInvoice(page);
    await page.click('[data-act=inv-mail]');
    await page.click('[data-act=mail-send]');
    await page.waitForSelector('.modal .err');
    check('mailen: geen toestemming geeft een melding', flat(await page.locator('.modal .err').innerText()).includes('toestemming'));
    eq('mailen: geen toestemming: niets verstuurd', gmail.requests.length, 0);
    check('mailen: geen toestemming: geen verzenddatum', (await stored(page)).entries[0].invoice.sentAt === undefined);
    await context.close();
  }

  // phone: the window fits
  {
    const { context, page } = await open({ viewport: { width: 390, height: 844 }, init: initFor(seed) });
    await wireGmail(context, 'ok');
    await makeInvoice(page);
    await page.click('[data-act=inv-mail]');
    await page.waitForSelector('.modal');
    eq('mailen telefoon: zonder horizontaal scrollen', (await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)) <= 1, true);
    const box = await page.locator('.modal').boundingBox();
    check('mailen telefoon: venster past op het scherm', box.x >= 0 && box.x + box.width <= 390 && box.y >= 0, JSON.stringify(box));
    await context.close();
  }
}

// --- 5j. Logo en telefoonnummer op de factuur --------------------------------------------------
{
  const company = { name: 'Testbedrijf', kvk: '12345678', btw: 'NL000000000B01', street: 'Teststraat 1', city: '1234 AB Teststad', email: 'info@example.com', iban: 'NL00TEST0000000000', invoiceNote: '', kor: false, payDays: 14, autoNumber: true, reservePct: 0, lastBackup: 0, modules: {} };
  const seed = { schemaVersion: 9, setup: true, demo: false, company, contacts: [], entries: [], recurring: [], bankLines: [], importRules: [], receipts: [], vatPayments: [], deleted: [], moduleData: {}, opening: { date: '', bank: 0, fixedAssets: 0, otherReceivables: 0, vat: 0, debts: 0 } };
  const { context, page } = await open({ init: `if (!localStorage.getItem('lumika.data')) localStorage.setItem('lumika.data', ${JSON.stringify(JSON.stringify(seed))});` });
  await go(page, 'instellingen');
  await page.fill('[name=phone]', '0612345678');
  await submit(page, 'settings');
  await page.waitForTimeout(150);
  eq('telefoon: opgeslagen bij het bedrijf', (await stored(page)).company.phone, '0612345678');
  await go(page, 'instellingen/huisstijl');
  check('logo: nog geen logo, keuzeknop aanwezig', (await page.locator('input[data-file=logo]').count()) === 1 && (await page.locator('[data-act=logo-del]').count()) === 0);

  // a PNG with transparent parts, made in the browser, becomes a small JPEG
  const png = await page.evaluate(async () => {
    const canvas = document.createElement('canvas');
    canvas.width = 1200;
    canvas.height = 300;
    const c = canvas.getContext('2d');
    c.fillStyle = '#0e5a62';
    c.fillRect(300, 50, 600, 200);
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
    return Array.from(new Uint8Array(await blob.arrayBuffer()));
  });
  await page.setInputFiles('input[data-file=logo]', { name: 'logo.png', mimeType: 'image/png', buffer: Buffer.from(png) });
  await page.waitForSelector('.logoprev img');
  const logo = (await stored(page)).company.logo;
  check('logo: bewaard als JPEG-data-URL', logo.startsWith('data:image/jpeg;base64,') && logo.length < 250_000, logo.slice(0, 40));
  const size = await page.evaluate((url) => new Promise((resolve) => { const i = new Image(); i.onload = () => resolve([i.width, i.height]); i.src = url; }), logo);
  check('logo: verkleind tot binnen 600 x 240', size[0] <= 600 && size[1] <= 240 && size[0] / size[1] === 4, JSON.stringify(size));
  check('logo: voorbeeld in Instellingen en knop Logo verwijderen', (await page.locator('[data-act=logo-del]').count()) === 1);

  // an invoice shows it, the pdf holds it
  await go(page, 'factuur');
  await page.fill('[name=party]', 'Klant BV');
  await page.locator('[data-line]').first().locator('[name=line_desc]').fill('Advies');
  await page.locator('[data-line]').first().locator('[name=line_unit]').fill('100,00');
  await submit(page, 'invoice');
  await page.waitForSelector('.invsheet');
  check('logo: staat op de factuur linksboven', (await page.locator('.invsheet .invlogo img').count()) === 1);
  check('telefoon: staat op de factuur', flat(await page.locator('.invsheet').innerText()).includes('0612345678'));
  const [pdf] = await Promise.all([page.waitForEvent('download'), page.click('[data-act=inv-pdf]')]);
  await pdf.saveAs(join(tmp, 'factuur-logo.pdf'));
  const text = readFileSync(join(tmp, 'factuur-logo.pdf')).toString('latin1');
  check('logo: pdf bevat de afbeelding', /\/Subtype \/Image \/Width 600 \/Height 150 .*\/Filter \/DCTDecode/.test(text) && text.includes('/XObject'));

  // a file that is not an image is refused with a message and nothing changes
  await go(page, 'instellingen/huisstijl');
  await page.setInputFiles('input[data-file=logo]', { name: 'x.png', mimeType: 'image/png', buffer: Buffer.from('geen afbeelding') });
  await page.waitForTimeout(400);
  check('logo: geen afbeelding geeft een melding', flat(await page.locator('#toast').innerText()).includes('kan niet worden gelezen'));
  eq('logo: bij een fout blijft het oude logo', (await stored(page)).company.logo, logo);

  await page.click('[data-act=logo-del]');
  await page.waitForTimeout(150);
  eq('logo: verwijderen', (await stored(page)).company.logo, '');
  await context.close();
}

// --- 5k. Verkopen: selectievakjes en acties op meerdere facturen -------------------------------------
{
  const company = { name: 'Testbedrijf', kvk: '12345678', btw: 'NL000000000B01', street: 'Teststraat 1', city: '1234 AB Teststad', email: 'info@example.com', iban: 'NL00TEST0000000000', invoiceNote: '', kor: false, payDays: 14, autoNumber: true, reservePct: 0, lastBackup: 0, modules: {} };
  const inv = (id, number, date, due, mail, extra = {}) => ({
    id, type: 'inc', date, party: `Klant ${number}`, desc: 'Advies', amount: 10000, vatRate: 21, number, status: 'open', paidDate: '', due, createdAt: 1, x: {},
    invoice: { delivery: date, buyer: { address: '', city: '', email: mail, btw: '' }, lines: [{ desc: 'Advies', qty100: 100, unit: 10000 }], ref: `K-${number}` }, ...extra,
  });
  const entries = () => [
    inv('sa', '2026-0001', '2026-10-01', '2026-10-15', 'a@example.com'),
    inv('sb', '2026-0002', '2026-11-02', '2026-11-16', 'b@example.com'),
    inv('sc', '2026-0003', '2026-10-20', '2026-11-03', 'c@example.com', { status: 'paid', paidDate: '2026-10-25' }),
    { id: 'sd', type: 'inc', date: '2026-11-04', party: 'Webshopklant', desc: 'Bestelling', amount: 5000, vatRate: 21, number: '', status: 'open', paidDate: '', due: '2026-11-18', createdAt: 1, x: {} },
  ];
  const seed = () => ({ schemaVersion: 9, setup: true, demo: false, company, contacts: [], entries: entries(), recurring: [], bankLines: [], importRules: [], receipts: [], vatPayments: [], deleted: [], moduleData: {}, opening: { date: '', bank: 0, fixedAssets: 0, otherReceivables: 0, vat: 0, debts: 0 } });
  const initFor = () => `if (!localStorage.getItem('lumika.data')) localStorage.setItem('lumika.data', ${JSON.stringify(JSON.stringify(seed()))});`;
  const wireGmail = async (context) => {
    const gmail = { requests: [] };
    await context.route('https://accounts.google.com/gsi/client', (route) =>
      route.fulfill({ contentType: 'text/javascript', body: `window.google = { accounts: { oauth2: { initTokenClient: (cfg) => ({ requestAccessToken: () => { setTimeout(() => cfg.callback({ access_token: 'mail-token', expires_in: 3600, scope: cfg.scope }), 20); } }) } } };` }));
    await context.route('https://gmail.googleapis.com/**', (route) => {
      gmail.requests.push(route.request().postData());
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ id: 'm1', threadId: 't1' }) });
    });
    return gmail;
  };
  const rawTo = (body) => /^To: (.+)$/m.exec(Buffer.from(JSON.parse(body).raw, 'base64url').toString('latin1'))?.[1];
  const tick = (page, id) => page.click(`input[data-act=sel-toggle][data-id=${id}]`);
  const barText = async (page) => flat(await page.locator('[data-salesbar]').innerText());

  // overview, ticking, filters
  {
    const { context, page } = await open({ init: initFor() });
    await go(page, 'verkoop');
    eq('verkopen: vier rijen met een selectievak', await page.locator('input[data-act=sel-toggle]').count(), 4);
    const text = flat(await page.locator('#view table').innerText());
    check('verkopen: statussen Verlopen, Openstaand en Betaald', text.includes('Verlopen') && text.includes('Openstaand') && text.includes('Betaald'), text);
    check('verkopen: kenmerk staat in de lijst', text.includes('K-2026-0001'));
    check('verkopen: nummer van een factuur is een link naar de factuur', (await page.locator('#view table a[href^="#factuurweergave/"]').count()) === 3);
    check('verkopen: zonder selectie uitleg en geen knoppen', (await barText(page)).includes('Vink verkopen aan') && (await page.locator('[data-salesbar] button').count()) === 0);
    await tick(page, 'sa');
    await tick(page, 'sb');
    check('verkopen: twee aangevinkt, bedrag in de balk', (await barText(page)).includes('2 geselecteerd') && (await barText(page)).includes('242,00'), await barText(page));
    check('verkopen: Mailen en PDF tellen de facturen', (await barText(page)).includes('Mailen (2)') && (await barText(page)).includes('PDF downloaden (2)'));
    await page.click('input[data-act=sel-all]');
    check('verkopen: alles selecteren', (await barText(page)).includes('4 geselecteerd'));
    check('verkopen: webshopverkoop is geen factuur: Mailen (3)', (await barText(page)).includes('Mailen (3)') && (await barText(page)).includes('3 van de 4'));
    await page.click('input[data-act=sel-all]');
    check('verkopen: alles weer uit', (await barText(page)).includes('Vink verkopen aan'));
    await tick(page, 'sd');
    check('verkopen: alleen een verkoop zonder factuur: Mailen uit', (await page.locator('[data-act=sel-mail][disabled]').count()) === 1 && (await page.locator('[data-act=sel-pdf][disabled]').count()) === 1);
    await page.click('[data-act=filter][data-f=late]');
    eq('verkopen: filter Verlopen toont een rij', await page.locator('input[data-act=sel-toggle]').count(), 1);
    check('verkopen: filter wisselen wist de selectie', (await barText(page)).includes('Vink verkopen aan'));
    await page.click('[data-act=filter][data-f=open]');
    eq('verkopen: filter Niet betaald toont drie rijen', await page.locator('input[data-act=sel-toggle]').count(), 3);
    await page.click('[data-act=filter][data-f=paid]');
    eq('verkopen: filter Betaald toont een rij', await page.locator('input[data-act=sel-toggle]').count(), 1);
    await context.close();
  }

  // csv and pdf of the ticked ones
  {
    const { context, page } = await open({ init: initFor() });
    await go(page, 'verkoop');
    await page.click('input[data-act=sel-all]');
    const [csv] = await Promise.all([page.waitForEvent('download'), page.click('[data-act=sel-csv]')]);
    await csv.saveAs(join(tmp, 'verkopen.csv'));
    const rows = readFileSync(join(tmp, 'verkopen.csv'), 'utf8').replace(/^\uFEFF/, '').split('\r\n');
    eq('csv: kop en vier rijen', rows.length, 5);
    check('csv: bedragen en status kloppen', rows.some((r) => r.startsWith('2026-0001;K-2026-0001;2026-10-01;2026-10-15;Klant 2026-0001;Advies;100,00;21,00;121,00;Verlopen;;')), rows.join(' | '));
    check('csv: betaalde factuur met betaaldatum', rows.some((r) => r.includes(';Betaald;2026-10-25;')));
    await page.click('input[data-act=sel-all]');
    await tick(page, 'sa');
    await tick(page, 'sb');
    await tick(page, 'sc');
    const [pdf] = await Promise.all([page.waitForEvent('download'), page.click('[data-act=sel-pdf]')]);
    eq('pdf: een bestand voor alle facturen', pdf.suggestedFilename(), 'facturen-3.pdf');
    await pdf.saveAs(join(tmp, 'facturen.pdf'));
    const bytes = readFileSync(join(tmp, 'facturen.pdf')).toString('latin1');
    check('pdf: drie pagina\'s met elk een eigen nummer', /\/Count 3 /.test(bytes) && ['2026-0001', '2026-0002', '2026-0003'].every((n) => bytes.toLowerCase().includes(Buffer.from(`Factuur ${n}`, 'latin1').toString('hex'))));
    await context.close();
  }

  // paid, delete
  {
    const { context, page } = await open({ init: initFor() });
    await go(page, 'verkoop');
    await tick(page, 'sa');
    await tick(page, 'sb');
    await tick(page, 'sc');
    await page.click('[data-act=sel-paid]');
    await page.waitForTimeout(150);
    let data = await stored(page);
    const byId = (id) => data.entries.find((e) => e.id === id);
    check('betaald: twee openstaande zijn betaald met de datum van vandaag', byId('sa').status === 'paid' && byId('sb').status === 'paid' && byId('sa').paidDate === '2026-11-08', JSON.stringify([byId('sa').paidDate, byId('sb').status]));
    eq('betaald: een eerdere betaaldatum blijft', byId('sc').paidDate, '2026-10-25');
    eq('betaald: de verkoop die niet was aangevinkt blijft open', byId('sd').status, 'open');
    check('betaald: melding', flat(await page.locator('#toast').innerText()).includes('2 verkopen als betaald'));

    check('betaald: selectie blijft staan na de actie', (await barText(page)).includes('3 geselecteerd'));
    await page.click('[data-act=sel-clear]');
    await tick(page, 'sd');
    await tick(page, 'sc');
    await page.click('[data-act=sel-del]');
    check('verwijderen: eerst een vraag', (await barText(page)).includes('Deze 2 verkopen verwijderen?') && (await barText(page)).includes('Dit kun je niet terugdraaien'));
    await page.click('[data-act=sel-del-no]');
    eq('verwijderen: Nee laat alles staan', (await stored(page)).entries.length, 4);
    await page.click('[data-act=sel-del]');
    await page.click('[data-act=sel-del-yes]');
    await page.waitForTimeout(150);
    data = await stored(page);
    check('verwijderen: alleen de aangevinkte zijn weg', data.entries.length === 2 && data.entries.every((e) => e.id === 'sa' || e.id === 'sb'));
    eq('verwijderen: rijen op het scherm', await page.locator('input[data-act=sel-toggle]').count(), 2);
    check('verwijderen: selectie is leeg', (await barText(page)).includes('Vink verkopen aan'));
    await context.close();
  }

  // mailing one by one: send, then skip
  {
    const { context, page } = await open({ init: initFor() });
    const gmail = await wireGmail(context);
    await go(page, 'verkoop');
    await tick(page, 'sa');
    await tick(page, 'sb');
    await page.click('[data-act=sel-mail]');
    await page.waitForSelector('[data-mail=to]');
    check('mailen meerdere: eerste venster is 1 van 2', flat(await page.locator('.modal h2').innerText()).includes('1 van 2'));
    eq('mailen meerdere: adres van de eerste', await page.inputValue('[data-mail=to]'), 'a@example.com');
    eq('mailen meerdere: er wordt niets verstuurd voor het klikken', gmail.requests.length, 0);
    await page.click('[data-act=mail-send]');
    await page.waitForFunction(() => /2 van 2/.test(document.querySelector('.modal h2')?.textContent ?? ''));
    eq('mailen meerdere: tweede venster heeft het adres van de tweede', await page.inputValue('[data-mail=to]'), 'b@example.com');
    check('mailen meerdere: laatste heeft geen Overslaan', (await page.locator('[data-act=mail-skip]').count()) === 0);
    await page.click('[data-act=mail-send]');
    await page.waitForSelector('.modal', { state: 'detached' });
    eq('mailen meerdere: twee berichten', gmail.requests.length, 2);
    check('mailen meerdere: naar beide klanten', rawTo(gmail.requests[0]) === 'a@example.com' && rawTo(gmail.requests[1]) === 'b@example.com');
    const data = await stored(page);
    check('mailen meerdere: beide facturen als verstuurd bewaard', data.entries.filter((e) => e.invoice?.sentAt).length === 2);
    check('mailen meerdere: melding', flat(await page.locator('#toast').innerText()).includes('2 van 2 facturen verstuurd'));
    check('mailen meerdere: lijst toont Gemaild op', flat(await page.locator('#view table').innerText()).includes('Gemaild op 8 nov 2026'));
    await context.close();
  }
  {
    const { context, page } = await open({ init: initFor() });
    const gmail = await wireGmail(context);
    await go(page, 'verkoop');
    await tick(page, 'sa');
    await tick(page, 'sb');
    await page.click('[data-act=sel-mail]');
    await page.waitForSelector('[data-mail=to]');
    await page.click('[data-act=mail-skip]');
    await page.waitForFunction(() => /2 van 2/.test(document.querySelector('.modal h2')?.textContent ?? ''));
    await page.click('[data-act=mail-send]');
    await page.waitForSelector('.modal', { state: 'detached' });
    eq('mailen overslaan: een bericht', gmail.requests.length, 1);
    eq('mailen overslaan: naar de tweede klant', rawTo(gmail.requests[0]), 'b@example.com');
    const data = await stored(page);
    check('mailen overslaan: alleen de verstuurde is gemarkeerd', !data.entries.find((e) => e.id === 'sa').invoice.sentAt && Boolean(data.entries.find((e) => e.id === 'sb').invoice.sentAt));
    await context.close();
  }
  {
    const { context, page } = await open({ init: initFor() });
    const gmail = await wireGmail(context);
    await go(page, 'verkoop');
    await tick(page, 'sa');
    await tick(page, 'sb');
    await page.click('[data-act=sel-mail]');
    await page.waitForSelector('[data-mail=to]');
    await page.keyboard.press('Escape');
    check('mailen stoppen: Escape sluit en er is niets verstuurd', (await page.locator('.modal').count()) === 0 && gmail.requests.length === 0);
    await context.close();
  }

  // phone: the list and the bar fit
  {
    const { context, page } = await open({ viewport: { width: 390, height: 844 }, init: initFor() });
    await go(page, 'verkoop');
    await page.click('input[data-act=sel-all]');
    eq('verkopen telefoon: zonder horizontaal scrollen', (await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)) <= 1, true);
    const box = await page.locator('[data-salesbar] .selbar').boundingBox();
    check('verkopen telefoon: balk past op het scherm', box.x >= 0 && box.x + box.width <= 391, JSON.stringify(box));
    await context.close();
  }
}

// --- 5l. Instellingen met menu en standaardteksten ------------------------------------------------
{
  const company = { name: 'Testbedrijf', kvk: '12345678', btw: 'NL000000000B01', street: 'Teststraat 1', city: '1234 AB Teststad', email: 'info@example.com', iban: 'NL00TEST0000000000', invoiceNote: '', kor: false, payDays: 14, autoNumber: true, reservePct: 0, lastBackup: 0, modules: {} };
  const seed = { schemaVersion: 9, setup: true, demo: false, company, contacts: [], entries: [], recurring: [], bankLines: [], importRules: [], receipts: [], vatPayments: [], deleted: [], moduleData: {}, opening: { date: '', bank: 0, fixedAssets: 0, otherReceivables: 0, vat: 0, debts: 0 } };
  const init = `if (!localStorage.getItem('lumika.data')) localStorage.setItem('lumika.data', ${JSON.stringify(JSON.stringify(seed))});`;
  const save = async (page) => {
    await submit(page, 'settings');
    await page.waitForTimeout(150);
  };
  const makeInvoice = async (page, { vat = null } = {}) => {
    await go(page, 'factuur');
    await page.fill('[name=party]', 'Klant BV');
    await page.press('[name=party]', 'Tab'); // a known customer fills in its address when the field is left
    await page.waitForTimeout(50);
    await page.fill('[name=buyerEmail]', 'klant@example.com');
    await page.fill('[name=ref]', 'Order 9');
    const row = page.locator('[data-line]').first();
    await row.locator('[name=line_desc]').fill('Advies');
    await row.locator('[name=line_unit]').fill('100,00');
    if (vat !== null) await page.selectOption('[name=vatRate]', String(vat));
    await submit(page, 'invoice');
    await page.waitForSelector('.invsheet', { timeout: 4000 }).catch(async () => {
      throw new Error(`factuur maken mislukt: ${await page.locator('form .err').innerText().catch(() => '(geen melding)')}`);
    });
  };

  // the menu
  {
    const { context, page } = await open({ init });
    await go(page, 'instellingen');
    const links = await page.locator('.setnav a').allInnerTexts();
    eq('instellingen: menu met zeven pagina\'s', links.length, 7);
    check('instellingen: Bedrijf is de eerste pagina en staat actief', (await page.locator('.setnav a[aria-current=page]').innerText()) === 'Bedrijf' && (await page.locator('[name=name]').count()) === 1);
    check('instellingen: groep Facturen in het menu', flat(await page.locator('.setnav').innerText()).toLowerCase().includes('facturen'));
    for (const [id, marker] of [['nummering', '[name=numberFormat]'], ['teksten', '[name=payText]'], ['mail', '[name=mailBody]'], ['huisstijl', 'input[data-file=logo]'], ['boekhouding', '[name=reservePct]'], ['gegevens', '[data-act=backup]']]) {
      await page.click(`.setnav a[href="#instellingen/${id}"]`);
      await page.waitForTimeout(60);
      check(`instellingen: pagina ${id}`, (await page.locator(marker).count()) >= 1 && (await page.locator('.setnav a[aria-current=page]').getAttribute('href')) === `#instellingen/${id}`);
    }
    await go(page, 'instellingen/bestaatniet');
    check('instellingen: onbekende pagina valt terug op Bedrijf', (await page.locator('[name=kvk]').count()) === 1);
    // saving one page does not touch the other pages
    await go(page, 'instellingen/boekhouding');
    await page.fill('[name=reservePct]', '25');
    await save(page);
    const data = await stored(page);
    check('instellingen: boekhouding bewaard, bedrijf ongemoeid', data.company.reservePct === 25 && data.company.name === 'Testbedrijf' && data.company.payDays === 14);
    await go(page, 'instellingen/boekhouding');
    await page.fill('[name=reservePct]', '250');
    await save(page);
    check('instellingen: ongeldig percentage geeft een melding', flat(await page.locator('form[data-form=settings] .err').innerText()).includes('tussen 0 en 100'));
    await context.close();
  }

  // numbering
  {
    const { context, page } = await open({ init });
    await go(page, 'instellingen/nummering');
    check('nummering: toont het volgende nummer', flat(await page.locator('#view').innerText()).includes('Het volgende nummer wordt: 2026-0001'));
    await page.fill('[name=numberFormat]', 'zonder volgnummer');
    await save(page);
    check('nummering: opmaak zonder {nr} wordt geweigerd', flat(await page.locator('form[data-form=settings] .err').innerText()).includes('{nr}'));
    await page.fill('[name=numberFormat]', 'F-{jaar}/{nr}');
    await page.fill('[name=numberDigits]', '3');
    await page.fill('[name=numberStart]', '27');
    await page.fill('[name=payDays]', '30');
    await save(page);
    const data = await stored(page);
    check('nummering: instellingen bewaard', data.company.numberFormat === 'F-{jaar}/{nr}' && data.company.numberDigits === 3 && data.company.numberStart === 27 && data.company.numberStartYear === 2026 && data.company.payDays === 30, JSON.stringify(data.company));
    check('nummering: volgende nummer volgt de opmaak en het startnummer', flat(await page.locator('#view').innerText()).includes('Het volgende nummer wordt: F-2026/027'));
    await makeInvoice(page);
    check('nummering: factuur krijgt het nummer', flat(await page.locator('.invsheet').innerText()).includes('Factuur F-2026/027'));
    const stored2 = await stored(page);
    eq('nummering: betaaltermijn van 30 dagen', stored2.entries[0].due, '2026-12-08');
    await makeInvoice(page);
    check('nummering: volgende factuur telt door', flat(await page.locator('.invsheet').innerText()).includes('Factuur F-2026/028'));
    check('nummering: betalingskenmerk uit het nieuwe nummer', flat(await page.locator('.invsheet').innerText()).includes('RF'));
    await context.close();
  }

  // texts on the invoice
  {
    const { context, page } = await open({ init });
    await go(page, 'instellingen/teksten');
    const shown = await page.inputValue('[name=payText]');
    check('teksten: standaardtekst staat in het veld', shown.includes('{bedrag}') && shown.includes('{betalingskenmerk}'));
    await save(page);
    eq('teksten: standaardtekst ongewijzigd bewaard als leeg', (await stored(page)).company.payText, '');
    await page.fill('[name=payText]', 'Maak {bedrag} over voor {vervaldatum} met {foutveld}.');
    await save(page);
    check('teksten: onbekend invulveld wordt geweigerd', flat(await page.locator('form[data-form=settings] .err').innerText()).includes('{foutveld}'));
    // clicking a field inserts it where the cursor is
    await page.fill('[name=payText]', 'Betaal ');
    await page.click('[name=payText]');
    await page.keyboard.press('End');
    await page.click('[data-act=tpl-insert][data-id=bedrag]');
    eq('teksten: invulveld ingevoegd', await page.inputValue('[name=payText]'), 'Betaal {bedrag}');
    await page.fill('[name=payText]', 'Maak {bedrag} over voor {vervaldatum} onder {nummer} ({kenmerk}).');
    await page.fill('[name=zeroText]', 'Btw verlegd naar de afnemer');
    await page.fill('[name=invoiceNote]', 'Dank voor uw opdracht');
    await save(page);
    const data = await stored(page);
    check('teksten: tekst bewaard', data.company.payText.startsWith('Maak {bedrag}') && data.company.zeroText === 'Btw verlegd naar de afnemer' && data.company.invoiceNote === 'Dank voor uw opdracht');
    await makeInvoice(page);
    const sheet = flat(await page.locator('.invsheet').innerText());
    check('teksten: eigen betaaltekst op de factuur', sheet.includes('Maak € 121,00 over voor 22 nov 2026 onder 2026-0001 (Order 9).'), sheet);
    check('teksten: extra tekst staat er ook onder', sheet.includes('Dank voor uw opdracht'));
    check('teksten: geen tekst voor 0% bij 21%', !sheet.includes('Btw verlegd'));
    const [pdf] = await Promise.all([page.waitForEvent('download'), page.click('[data-act=inv-pdf]')]);
    await pdf.saveAs(join(tmp, 'eigen-tekst.pdf'));
    check('teksten: ook in de pdf', readFileSync(join(tmp, 'eigen-tekst.pdf')).toString('latin1').toLowerCase().includes(Buffer.from('over voor 22 nov 2026 onder 2026-0001', 'latin1').toString('hex')));
    await makeInvoice(page, { vat: 0 });
    check('teksten: tekst bij 0% btw staat op de factuur', flat(await page.locator('.invsheet').innerText()).includes('Btw verlegd naar de afnemer'));
    // the preview on the settings page uses the latest invoice
    await go(page, 'instellingen/teksten');
    check('teksten: voorbeeld bij de laatste factuur', flat(await page.locator('.tplpreview').first().innerText()).includes('Zo ziet het eruit bij factuur 2026-0002'));
    // restoring the built-in text
    await page.click('[data-act=tpl-default][data-id=payText]');
    check('teksten: standaardtekst terugzetten', (await page.inputValue('[name=payText]')).startsWith('Wij verzoeken u vriendelijk'));
    await save(page);
    eq('teksten: terug naar de ingebouwde tekst', (await stored(page)).company.payText, '');
    await context.close();
  }

  // KOR text
  {
    const korSeed = { ...seed, company: { ...company, kor: true } };
    const { context, page } = await open({ init: `if (!localStorage.getItem('lumika.data')) localStorage.setItem('lumika.data', ${JSON.stringify(JSON.stringify(korSeed))});` });
    await go(page, 'instellingen/teksten');
    await page.fill('[name=korText]', 'Vrijgesteld op grond van de KOR.');
    await save(page);
    await makeInvoice(page);
    check('KOR-tekst: eigen tekst op de factuur, niet de standaardtekst', flat(await page.locator('.invsheet').innerText()).includes('Vrijgesteld op grond van de KOR.') && !flat(await page.locator('.invsheet').innerText()).includes('kleineondernemersregeling'));
    await context.close();
  }

  // mail
  {
    const { context, page } = await open({ init });
    await go(page, 'instellingen/mail');
    eq('mail: standaardonderwerp in het veld', await page.inputValue('[name=mailSubject]'), 'Factuur {nummer} van {bedrijf}');
    await save(page);
    const plain = await stored(page);
    check('mail: ongewijzigde standaardtekst wordt als leeg bewaard', plain.company.mailSubject === '' && plain.company.mailBody === '');
    await page.fill('[name=mailSubject]', 'Uw factuur {nummer} ({kenmerk})');
    await page.fill('[name=mailBody]', 'Dag {klant},\n\nZie bijlage voor {bedrag}.\n\n{betaaltekst}\n\nGroet,\n{bedrijf}');
    await save(page);
    check('mail: eigen tekst bewaard met regeleinden', (await stored(page)).company.mailBody.includes('\n\nZie bijlage'));
    await page.fill('[name=mailBody]', 'Hoi {klantnaam}');
    await save(page);
    check('mail: onbekend invulveld wordt geweigerd', flat(await page.locator('form[data-form=settings] .err').innerText()).includes('{klantnaam}'));
    await makeInvoice(page);
    await page.click('[data-act=inv-mail]');
    await page.waitForSelector('[data-mail=to]');
    eq('mail: onderwerp uit de instellingen', await page.inputValue('[data-mail=subject]'), 'Uw factuur 2026-0001 (Order 9)');
    const body = await page.inputValue('[data-mail=body]');
    check('mail: tekst uit de instellingen met betaaltekst', body.startsWith('Dag Klant BV,\n\nZie bijlage voor') && body.includes('Wij verzoeken u vriendelijk het bedrag') && body.endsWith('Groet,\nTestbedrijf'), body);
    await context.close();
  }

  // phone: menu and pages fit
  {
    const { context, page } = await open({ viewport: { width: 390, height: 844 }, init });
    for (const id of ['bedrijf', 'nummering', 'teksten', 'mail']) {
      await go(page, `instellingen/${id}`);
      check(`instellingen telefoon (${id}): zonder horizontaal scrollen`, (await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)) <= 1);
    }
    const nav = await page.locator('.setnav').boundingBox();
    check('instellingen telefoon: menu past in de breedte', nav.x >= 0 && nav.x + nav.width <= 391, JSON.stringify(nav));
    await context.close();
  }
}

// --- 5f. The assistant (the page against a made-up engine; the real engine file is only checked on a device without WebGPU) ------
{
  const company = { name: 'Testbedrijf', kvk: '12345678', btw: 'NL000000000B01', street: 'Teststraat 1', city: '1234 AB Teststad', email: 'info@example.com', iban: 'NL00TEST0000000000', invoiceNote: '', kor: false, payDays: 14, autoNumber: true, reservePct: 0, lastBackup: 0, modules: {} };
  const exp = (id, party, desc, amount, extra = {}) => ({ id, type: 'exp', date: '2026-10-05', party, desc, amount, vatRate: 21, cat: 'Overig', bizPct: 100, receipt: true, createdAt: 1, x: {}, ...extra });
  const bankLine = (id, name, desc, amount, status = 'open') => ({ id, key: `k:${id}`, date: '2026-10-12', amount, name, desc, status, note: status === 'other' ? 'x' : '', entryIds: [] });
  const seed = {
    schemaVersion: 9, setup: true, demo: false, company, contacts: [],
    entries: [
      exp('x1', 'Shopify', 'Abonnement oktober', 3900),
      exp('x2', 'Esso', 'Tanken', 5000),
      { id: 'i1', type: 'inc', date: '2026-10-03', party: 'Klant', desc: 'Werk', amount: 100_00, vatRate: 21, number: '', status: 'paid', paidDate: '2026-10-04', due: '', createdAt: 1, x: {} },
    ],
    recurring: [],
    bankLines: [bankLine('l1', 'Google Ireland', 'Advertenties NL91ABNA0417164300 factuur 5551234567', -12100), bankLine('l2', 'Eigen rekening', 'Overboeking', -5000, 'other')],
    importRules: [], receipts: [], vatPayments: [], deleted: [], moduleData: {}, opening: { date: '', bank: 0, fixedAssets: 0, otherReceivables: 0, vat: 0, debts: 0 },
  };
  const initFor = (data) => `if (!localStorage.getItem('lumika.data')) localStorage.setItem('lumika.data', ${JSON.stringify(JSON.stringify(data))});`;
  // The made-up engine has the same functions as src/ai/engine.js; it keeps what it was asked in window.__ai.
  const fakeEngine = (preflight = '{ ok: true }') => `
    window.__ai = { prompts: [], loaded: 0, removed: 0 };
    const pick = (line) => (/Shopify/.test(line) ? 'Software en abonnementen' : /Esso/.test(line) ? 'Reis en vervoer' : 'Marketing');
    export async function preflight() { return ${preflight}; }
    export async function isCached() { return false; }
    export async function load({ modelId, onProgress }) { window.__ai.loaded += 1; window.__ai.model = modelId; onProgress({ progress: 0.5, text: 'Half klaar' }); onProgress({ progress: 1, text: 'Klaar' }); }
    export async function complete({ system, user, schema }) {
      window.__ai.prompts.push({ system, user, schema: Boolean(schema) });
      if (schema) return JSON.stringify({ results: user.split('\\n').map((line, nr) => ({ nr, soort: pick(line), btw: 21 })) });
      return 'Je winst is € 150,00.';
    }
    export function interrupt() {}
    export async function unload() {}
    export async function removeModel() { window.__ai.removed += 1; }`;
  const js = (body) => ({ status: 200, contentType: 'text/javascript', body });
  const engineRequests = [];

  {
    const { context, page } = await open({ init: initFor(seed) });
    await page.route('**/ai/engine.js', (route) => {
      engineRequests.push(route.request().url());
      return route.fulfill(js(fakeEngine()));
    });
    await go(page, 'assistent');
    check('assistent: pagina met uitleg en zonder dat de engine geladen is', flat(await page.locator('#view').innerText()).includes('op je eigen apparaat draait') && engineRequests.length === 0);
    check('assistent: staat als knop rechtsboven', (await page.locator('#topright a[href="#assistent"]').count()) === 1);
    check('assistent: kleine model is de standaard', (await page.locator('[data-ai=model]').inputValue()).startsWith('Qwen2.5-1.5B'));
    await page.click('[data-act=ai-on]');
    await page.waitForSelector('[data-act=ai-download]');
    check('assistent: eerst toestemming om te downloaden, met de herkomst genoemd', flat(await page.locator('#view').innerText()).includes('huggingface.co') && flat(await page.locator('#view').innerText()).includes('raw.githubusercontent.com'));
    eq('assistent: de engine is één keer opgehaald', engineRequests.length, 1);
    await page.click('[data-act=ai-download]');
    await page.waitForSelector('[data-act=ai-scan]');
    eq('assistent: model geladen met de gekozen naam', await page.evaluate(() => window.__ai.model), 'Qwen2.5-1.5B-Instruct-q4f16_1-MLC');

    await page.click('[data-act=ai-scan]');
    await page.waitForSelector('form[data-form=aiapply]');
    const listText = flat(await page.locator('form[data-form=aiapply]').innerText());
    check('assistent: voorstellen voor twee uitgaven en een betaling', (await page.locator('form[data-form=aiapply] li').count()) === 3, listText);
    eq('assistent: soort voor Shopify', await page.locator('[data-ai=cat][data-key="exp:x1"]').inputValue(), 'Software en abonnementen');
    eq('assistent: soort voor Esso', await page.locator('[data-ai=cat][data-key="exp:x2"]').inputValue(), 'Reis en vervoer');
    eq('assistent: soort voor de betaling', await page.locator('[data-ai=cat][data-key="bank:l1"]').inputValue(), 'Marketing');
    check('assistent: een bestaande uitgave krijgt geen btw-keuze, een betaling wel', (await page.locator('[data-ai=vat][data-key="exp:x1"]').count()) === 0 && (await page.locator('[data-ai=vat][data-key="bank:l1"]').count()) === 1);
    check('assistent: niets is vooraf aangevinkt', (await page.locator('[data-ai=pick]:checked').count()) === 0);
    const prompts = await page.evaluate(() => window.__ai.prompts);
    const sent = prompts.map((p) => `${p.system}\n${p.user}`).join('\n');
    check('assistent: het model kreeg geen rekeningnummer of lang nummer', !/NL91|ABNA|5551234567/.test(sent) && sent.includes('Google Ireland'), sent);
    check('assistent: het model kreeg een schema met de toegestane soorten', prompts.every((p) => p.schema === true));
    check('assistent: er is nog niets veranderd', (await stored(page)).entries.filter((e) => e.type === 'exp').every((e) => e.cat === 'Overig') && (await stored(page)).entries.length === 3);

    await page.click('[data-act=ai-pick-all]');
    await page.click('[data-ai=pick][data-key="exp:x2"]'); // Esso off again
    await page.selectOption('[data-ai=cat][data-key="exp:x1"]', 'Inkoop en materiaal');
    await page.selectOption('[data-ai=vat][data-key="bank:l1"]', '9');
    await submit(page, 'aiapply');
    const banner = flat(await page.locator('#banner').innerText());
    check('assistent: bevestiging noemt wat er gaat gebeuren', banner.includes('de soort van één uitgave aanpassen') && banner.includes('één betaling als uitgave boeken'), banner);
    check('assistent: voor de bevestiging is nog niets veranderd', (await stored(page)).entries.length === 3);
    await page.click('[data-act=pending-yes]');
    await page.waitForTimeout(100);
    const after = await stored(page);
    eq('assistent: gekozen soort voor Shopify is overgenomen', after.entries.find((e) => e.id === 'x1').cat, 'Inkoop en materiaal');
    eq('assistent: Esso is niet aangeraakt', after.entries.find((e) => e.id === 'x2').cat, 'Overig');
    const booked = after.entries.find((e) => e.type === 'exp' && e.id !== 'x1' && e.id !== 'x2');
    check('assistent: de betaling is geboekt met het bankbedrag, de soort en de gekozen btw', booked && booked.amount === 12100 && booked.cat === 'Marketing' && booked.vatRate === 9, JSON.stringify(booked));
    eq('assistent: de bankregel is gekoppeld', after.bankLines.find((l) => l.id === 'l1').status, 'linked');
    check('assistent: de overgenomen voorstellen staan niet meer in de lijst', (await page.locator('form[data-form=aiapply] li').count()) === 1);
    check('assistent: melding van wat er is gedaan', flat(await page.locator('#view').innerText()).includes('1 soort aangepast, 1 betaling geboekt'));

    await page.fill('form[data-form=aiask] [name=question]', 'Wat is mijn winst?');
    await submit(page, 'aiask');
    await page.waitForSelector('[data-ai-answer]');
    const answerText = flat(await page.locator('[data-ai-answer]').innerText());
    check('assistent: antwoord met de vraag erbij', answerText.includes('Wat is mijn winst?') && answerText.includes('Je winst is € 150,00.'), answerText);
    await page.click('[data-ai-answer] summary');
    check('assistent: de cijfers van Lumika staan onder het antwoord', flat(await page.locator('[data-ai-answer]').innerText()).includes('Omzet 2026 (zonder btw): € 100,00'));
    const asked = (await page.evaluate(() => window.__ai.prompts)).at(-1);
    check('assistent: de vraag ging met de cijfers mee, zonder schema', asked.user.startsWith('Cijfers:') && asked.user.includes('Vraag: Wat is mijn winst?') && asked.schema === false);

    await page.click('[data-act=ai-remove]');
    check('assistent: verwijderen vraagt eerst om bevestiging', flat(await page.locator('#banner').innerText()).includes('van dit apparaat verwijderd'));
    await page.click('[data-act=pending-yes]');
    await page.waitForSelector('[data-act=ai-on]');
    eq('assistent: model is verwijderd', await page.evaluate(() => window.__ai.removed), 1);
    await context.close();
  }

  {
    const { context, page } = await open({ init: initFor(seed) });
    await page.route('**/ai/engine.js', (route) => route.fulfill(js(fakeEngine("{ ok: false, reason: 'no-webgpu' }"))));
    await go(page, 'assistent');
    await page.click('[data-act=ai-on]');
    await page.waitForSelector('.err');
    check('assistent: zonder WebGPU een duidelijke melding en geen knop om te downloaden', flat(await page.locator('#view .err').innerText()).includes('WebGPU') && (await page.locator('[data-act=ai-download]').count()) === 0);
    await context.close();
  }

  {
    const { context, page } = await open({ init: initFor(seed) });
    await page.route('**/ai/engine.js', (route) => route.fulfill({ status: 404, body: 'nee' }));
    await go(page, 'assistent');
    await page.click('[data-act=ai-on]');
    await page.waitForSelector('.err');
    check('assistent: zonder enginebestand (demo) een duidelijke melding', flat(await page.locator('#view .err').innerText()).includes('alleen in de echte Lumika-app'));
    await context.close();
  }

  {
    // The real engine file, as built: it must load under the page's own security rules and report what the device can do.
    const { context, page } = await open({ init: initFor(seed) });
    await page.route('**/ai/engine.js', (route) => route.fulfill({ status: 200, contentType: 'text/javascript', body: readFileSync(join(root, 'dist', 'ai', 'engine.js')) }));
    await go(page, 'assistent');
    await page.click('[data-act=ai-on]');
    await page.waitForSelector('.err, [data-act=ai-download]', { timeout: 20000 });
    const text = flat(await page.locator('#view').innerText());
    check('assistent: de echte engine laadt in de browser en meldt wat dit apparaat kan', /WebGPU|grafische chip/.test(text) || text.includes('huggingface.co'), text.slice(0, 300));
    await context.close();
  }

  {
    const { context, page } = await open({ viewport: { width: 390, height: 844 }, init: initFor(seed) });
    await page.click('[data-act=sheet-more]');
    check('assistent: staat onder Meer op een telefoon', (await page.locator('#sheet a', { hasText: 'Assistent' }).count()) === 1);
    await go(page, 'assistent');
    check('assistent telefoon: zonder horizontaal scrollen', (await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)) <= 1);
    await context.close();
  }
  const csp = /Content-Security-Policy" content="([^"]*)"/.exec(appHtml.toString())?.[1] ?? '';
  check('assistent: de beveiligingsregels staan alleen de modelbronnen toe, nergens anders', csp.includes("script-src 'sha256-") && csp.includes("'self'") && csp.includes('https://huggingface.co') && !csp.includes("'unsafe-eval'") && !csp.includes('worker-src') && csp.includes("default-src 'none'"), csp);
}

// --- 6. Whole-app sanity ------------------------------------------------------------------------
eq('geen scriptfouten in de browser', pageErrors.join(' | '), '');

await browser.close();
appServer.close();
console.log(`${passed} controles geslaagd, ${failures.length} mislukt`);
if (failures.length) {
  for (const f of failures) console.error(`  ✗ ${f}`);
  process.exit(1);
}
