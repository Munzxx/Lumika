// A small test page for the encrypted vault, to try it on a PC and a phone with real Google Drive.
// It holds invented test lines only. It is built into dist/vault-lab/index.html and is not part of the app.

import { ConflictError, StorageError } from '../js/vault/storage/errors.js';
import { FileHandleStorage } from '../js/vault/storage/file-handle.js';
import { GoogleDriveStorage } from '../js/vault/storage/google-drive.js';
import { VaultStore } from '../js/vault/vault-store.js';

const SCOPE = 'https://www.googleapis.com/auth/drive.appdata';
const $ = (id) => document.getElementById(id);

const remember = {
  get(key) {
    try {
      return localStorage.getItem(`lab.${key}`);
    } catch {
      return null;
    }
  },
  set(key, value) {
    try {
      localStorage.setItem(`lab.${key}`, value);
    } catch {
      /* private mode: the page still works, it just forgets */
    }
  },
};

// ---------------------------------------------------------------------------------------------
// Log

function log(message, level = '') {
  const stamp = new Date().toLocaleTimeString('nl-NL');
  $('log').textContent += `${stamp} ${level ? `[${level}] ` : ''}${message}\n`;
  $('log').scrollTop = $('log').scrollHeight;
}

function explain(error) {
  if (error instanceof ConflictError) return 'GEWEIGERD: het bestand is ondertussen ergens anders gewijzigd. Er is niets overschreven.';
  if (error instanceof StorageError || error?.name === 'VaultError') return `${error.code ?? 'fout'}: ${error.message}`;
  return `${error?.name ?? 'Fout'}: ${error?.message ?? error}`;
}

// ---------------------------------------------------------------------------------------------
// This device

function describeDevice() {
  const standalone = navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;
  const rows = [
    ['Draait als app op het beginscherm', standalone ? 'ja' : 'nee (gewone browser)'],
    ['Veilige verbinding (https)', isSecureContext ? 'ja' : 'nee'],
    ['Versleuteling beschikbaar', globalThis.crypto?.subtle ? 'ja' : 'nee'],
    ['Bestand op de computer kiezen', 'showSaveFilePicker' in window ? 'ja' : 'nee'],
  ];
  const list = $('envlist');
  for (const [name, value] of rows) {
    const li = document.createElement('li');
    li.textContent = `${name}: ${value}`;
    list.append(li);
  }
  navigator.storage?.persisted?.().then((persisted) => {
    const li = document.createElement('li');
    li.textContent = `Browseropslag blijvend: ${persisted ? 'ja' : 'nee'}`;
    list.append(li);
  });
  log(`Gestart. ${navigator.userAgent}`);
}

// ---------------------------------------------------------------------------------------------
// Google login (Google Identity Services, token model: a pop-up, short-lived tokens)

const google = { token: null, expires: 0, client: null, script: null };

function loadGoogleScript() {
  if (google.script) return google.script;
  google.script = new Promise((resolve, reject) => {
    const tag = document.createElement('script');
    tag.src = 'https://accounts.google.com/gsi/client';
    tag.onload = resolve;
    tag.onerror = () => reject(new Error('Het Google-inlogscript kon niet worden geladen.'));
    document.head.append(tag);
  });
  return google.script;
}

function tokenValid() {
  return google.token !== null && Date.now() < google.expires - 60_000;
}

function showLoginState() {
  const ok = tokenValid();
  $('loginstate').textContent = ok ? `ingelogd (nog ${Math.max(0, Math.round((google.expires - Date.now()) / 60_000))} min)` : 'niet ingelogd';
  $('loginstate').className = `state ${ok ? 'ok' : 'no'}`;
}

/** Must be called from a tap or click: browsers block the pop-up otherwise. */
async function login() {
  const clientId = $('clientid').value.trim();
  if (!clientId) throw new Error('Vul eerst het Google client-ID in.');
  remember.set('clientId', clientId);
  // The pop-up must open straight from the tap, so the script is loaded at page start and nothing is awaited before it.
  if (!globalThis.google?.accounts?.oauth2) throw new Error('Het Google-inlogscript is nog niet geladen. Wacht even en probeer opnieuw.');
  const started = Date.now();
  const response = await new Promise((resolve, reject) => {
    const client = globalThis.google.accounts.oauth2.initTokenClient({
      client_id: clientId,
      scope: SCOPE,
      callback: resolve,
      error_callback: (error) => reject(new Error(`Inloggen mislukt of gesloten (${error?.type ?? 'onbekend'}).`)),
    });
    client.requestAccessToken({ prompt: '' });
  });
  if (response.error) throw new Error(`Google: ${response.error}`);
  google.token = response.access_token;
  google.expires = Date.now() + Number(response.expires_in) * 1000;
  log(`Ingelogd in ${((Date.now() - started) / 1000).toFixed(1)} s. Token geldig voor ${response.expires_in} s. Toegestaan: ${response.scope}`, 'ok');
  showLoginState();
}

// ---------------------------------------------------------------------------------------------
// Vault

const state = { store: null, data: null, fileHandle: null };

function makeStorage() {
  if ($('where').value === 'drive') {
    return new GoogleDriveStorage({
      getToken: async () => {
        if (!tokenValid()) throw new StorageError('auth', 'Je login is verlopen. Tik op "Inloggen bij Google".');
        return google.token;
      },
    });
  }
  if (!state.fileHandle) throw new Error('Kies eerst een bestand.');
  return new FileHandleStorage(state.fileHandle);
}

function newStore() {
  const lastSeenRev = Number(remember.get(`rev.${$('where').value}`) ?? 0);
  state.store = new VaultStore(makeStorage(), { lastSeenRev });
  return state.store;
}

function saveRev() {
  remember.set(`rev.${$('where').value}`, String(state.store.lastSeenRev));
}

function showData() {
  const open = state.store?.unlocked && state.data;
  $('work').hidden = !open;
  if (!open) return;
  $('rev').textContent = `Revisie ${state.store.session.rev}. Dit is wat er nu in de kluis staat:`;
  const list = $('notes');
  list.replaceChildren();
  for (const note of state.data.notes) {
    const li = document.createElement('li');
    li.textContent = `${note.text} (${note.device}, ${new Date(note.at).toLocaleTimeString('nl-NL')})`;
    list.append(li);
  }
  if (!state.data.notes.length) list.append(Object.assign(document.createElement('li'), { textContent: '(nog geen regels)' }));
}

function deviceName() {
  const standalone = navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;
  const kind = /iPhone|iPad|Android/.test(navigator.userAgent) ? 'telefoon' : 'pc';
  return standalone ? `${kind}-app` : kind;
}

/** Wraps a button action: logs the outcome and keeps the page usable after an error. */
function action(id, fn) {
  $(id).addEventListener('click', async () => {
    const button = $(id);
    button.disabled = true;
    try {
      await fn();
    } catch (error) {
      log(explain(error), 'fout');
      if (error instanceof StorageError && error.code === 'auth') showLoginState();
    } finally {
      button.disabled = false;
    }
  });
}

action('login', login);

action('pickfile', async () => {
  if (!('showSaveFilePicker' in window)) throw new Error('Dit apparaat kan geen bestand kiezen. Gebruik Google Drive.');
  state.fileHandle = await window.showSaveFilePicker({ suggestedName: 'lumika-test.vault', types: [{ description: 'Lumika-kluis', accept: { 'application/json': ['.vault'] } }] });
  $('filestate').textContent = state.fileHandle.name;
  $('filestate').className = 'state ok';
  log(`Bestand gekozen: ${state.fileHandle.name}`, 'ok');
});

action('check', async () => {
  const store = newStore();
  const exists = await store.exists();
  $('vaultstate').textContent = exists ? 'Er staat al een kluis. Open hem met je wachtwoord.' : 'Er staat nog geen kluis. Je kunt er een maken.';
  log(exists ? 'Kluis gevonden.' : 'Geen kluis gevonden.', 'ok');
});

action('create', async () => {
  const store = newStore();
  const started = performance.now();
  const { recoveryKey } = await store.create({ password: $('pw').value, data: { notes: [] } });
  state.data = { notes: [] };
  $('recovery').textContent = recoveryKey;
  $('recbox').hidden = false;
  saveRev();
  log(`Kluis gemaakt en opgeslagen in ${((performance.now() - started) / 1000).toFixed(1)} s (inclusief versleuteling).`, 'ok');
  showData();
});

async function openWith(credentials) {
  const store = newStore();
  const started = performance.now();
  const { data, rolledBack } = await store.open(credentials);
  state.data = data;
  $('recbox').hidden = true;
  saveRev();
  log(`Kluis geopend in ${((performance.now() - started) / 1000).toFixed(1)} s. Revisie ${store.session.rev}.`, 'ok');
  if (rolledBack) log('LET OP: dit is een oudere versie dan je eerder op dit apparaat zag. Iemand heeft mogelijk een oud bestand teruggezet.', 'waarschuwing');
  showData();
}

action('unlock', () => openWith({ password: $('pw').value }));
action('unlockrec', () => openWith({ recovery: $('rec').value }));

action('lock', async () => {
  state.store?.lock();
  state.data = null;
  $('pw').value = '';
  $('rec').value = '';
  log('Vergrendeld: de sleutels zijn uit het geheugen gewist.', 'ok');
  showData();
});

action('add', async () => {
  const next = { notes: [...state.data.notes, { text: `regel ${state.data.notes.length + 1}`, device: deviceName(), at: Date.now() }] };
  const started = performance.now();
  await state.store.save(next);
  state.data = next;
  saveRev();
  log(`Opgeslagen als revisie ${state.store.session.rev} in ${((performance.now() - started) / 1000).toFixed(1)} s.`, 'ok');
  showData();
});

action('reload', async () => {
  const credentials = $('pw').value ? { password: $('pw').value } : { recovery: $('rec').value };
  const { data } = await state.store.open(credentials);
  state.data = data;
  log(`Opnieuw geladen: revisie ${state.store.session.rev}.`, 'ok');
  showData();
});

$('where').addEventListener('change', () => {
  $('drive-box').hidden = $('where').value !== 'drive';
  $('file-box').hidden = $('where').value !== 'file';
  state.store?.lock();
  state.data = null;
  showData();
});

$('copylog').addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText($('log').textContent);
    log('Logboek gekopieerd.', 'ok');
  } catch {
    log('Kopiëren is hier niet gelukt. Selecteer de tekst met de hand.', 'fout');
  }
});

// ---------------------------------------------------------------------------------------------
// Start

$('clientid').value = remember.get('clientId') ?? '';
$('loginnote').textContent = `Je login blijft alleen in het geheugen van deze pagina. Bij verversen moet je opnieuw inloggen. Toestemming die hier gevraagd wordt: ${SCOPE}`;
if (!('showSaveFilePicker' in window)) $('where').querySelector('option[value="file"]').disabled = true;
setInterval(showLoginState, 30_000);
loadGoogleScript().catch((error) => log(error.message, 'fout'));
describeDevice();
showLoginState();
