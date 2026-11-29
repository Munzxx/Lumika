// The start screen: where the data is kept and how to unlock it. It runs before the app itself and resolves
// when the data is ready. Four situations:
//  - first time: choose Google Drive, a file on this computer, or the example data;
//  - a vault was chosen before: unlock it with the password (or the recovery key);
//  - this browser still holds unencrypted data from before 6.0: offer to move it into a vault, or carry on as before;
//  - the example data: nothing is saved at all.

import { buildDemoData } from '../demo/demo-data.js';
import { esc } from '../core/escape.js';
import { buildBackup } from '../store/backup.js';
import { store } from '../store/instance.js';
import { DataError } from '../store/readers.js';
import { defaultData, parseData } from '../store/schema.js';
import { forgetFileHandle, hasLegacyData, loadFileHandle, readMode, readVaultConfig, removeLegacyData, saveFileHandle, writeMode } from '../vault/config.js';
import { currentToken, loginGoogle, preloadGoogle, tokenValid } from '../vault/google-auth.js';
import { attachVault, runtime } from '../vault/session.js';
import { ConflictError, StorageError } from '../vault/storage/errors.js';
import { FileHandleStorage } from '../vault/storage/file-handle.js';
import { GoogleDriveStorage } from '../vault/storage/google-drive.js';
import { VaultStore } from '../vault/vault-store.js';
import { MIN_PASSWORD_LENGTH, VaultError } from '../vault/vault.js';
import { saveFile } from './files.js';
import { state } from './state.js';
import { LOGO } from './views/welcome.js';

const supportsFile = () => typeof window !== 'undefined' && 'showSaveFilePicker' in window && 'showOpenFilePicker' in window;
const PICKER_TYPES = [{ description: 'Lumika-kluis', accept: { 'application/json': ['.vault'] } }];

/** Data from a vault, read strictly. A vault that holds something else (for example the one the test page makes) is refused with a plain message. */
function readVaultData(data) {
  try {
    return parseData(data);
  } catch (error) {
    if (!(error instanceof DataError)) throw error;
    throw new DataError(`Deze kluis bevat geen boekhouding die Lumika kan lezen (${error.message}). Is het een testkluis? Verwijder hem dan en maak een nieuwe.`);
  }
}

function explain(error) {
  if (error instanceof VaultError || error instanceof StorageError || error instanceof DataError || error instanceof ConflictError) return error.message;
  if (error?.name === 'AbortError') return '';
  return `Er ging iets mis: ${error?.message ?? error}`;
}

export function runGate() {
  return new Promise((resolve) => {
    const root = document.getElementById('gate');
    const app = document.getElementById('app');
    const config = readVaultConfig();
    const legacy = hasLegacyData();
    const ui = {
      view: readMode() === 'vault' && config ? 'unlock' : legacy ? 'migrate' : 'welcome',
      where: config?.where ?? null,
      migrating: false,
      initialData: null,
      error: '',
      notice: '',
      busy: false,
      recovery: '',
      useRecovery: false,
      pending: null, // { vault, where, handle }
    };

    preloadGoogle();
    app.hidden = true;
    root.hidden = false;

    // -----------------------------------------------------------------------------------------
    // Drawing

    const card = (inner) => `<div class="gate-card"><div class="logo">${LOGO}<span>Lumika</span></div>${inner}</div>`;
    const message = () => `${ui.notice ? `<p class="gate-note" role="status">${esc(ui.notice)}</p>` : ''}${ui.error ? `<p class="gate-error" role="alert">${esc(ui.error)}</p>` : ''}`;
    const btn = (act, label, cls = '') => `<button class="btn ${cls}" type="button" data-g="${act}"${ui.busy ? ' disabled' : ''}>${label}</button>`;

    function viewWelcome() {
      return card(`<h1>Waar bewaar je je boekhouding?</h1>
        <p class="lead">Lumika heeft geen eigen server. Je gegevens staan in één versleuteld bestand op een plek die jij kiest. Alleen jij kunt het openen, met een wachtwoord.</p>
        ${message()}
        <div class="gate-choices">
          ${btn('drive', '<b>Google Drive</b><span>Werkt op pc en telefoon. Het bestand staat in een verborgen map van je eigen Drive, alleen versleuteld.</span>', 'choice')}
          ${supportsFile() ? `${btn('file-new', '<b>Nieuw bestand op deze computer</b><span>Je kiest zelf de map, bijvoorbeeld een map die al met een cloud meebeweegt. Alleen in Chrome en Edge.</span>', 'choice')}${btn('file-open', '<b>Bestaand kluisbestand openen</b><span>Een bestand dat je eerder maakte.</span>', 'choice ghost')}` : '<p class="hint">Opslaan in een bestand op deze computer werkt alleen in Chrome en Edge.</p>'}
          ${btn('demo', '<b>Eerst proberen met voorbeeldgegevens</b><span>Een fictief bedrijf. Er wordt niets bewaard.</span>', 'choice ghost')}
        </div>
        <p class="hint">Lumika helpt je met de administratie en is geen vervanging van een boekhouder of belastingadviseur.</p>`);
    }

    function viewMigrate() {
      return card(`<h1>Je gegevens veilig bewaren</h1>
        <p class="lead">Er staan boekhoudgegevens in deze browser, zonder versleuteling. Zet ze over naar een versleutelde kluis. Je krijgt eerst een back-upbestand, en de gegevens in de browser worden pas gewist als de kluis is gecontroleerd.</p>
        ${message()}
        <div class="gate-choices">
          ${btn('migrate-drive', '<b>Overzetten naar Google Drive</b><span>Werkt op pc en telefoon.</span>', 'choice')}
          ${supportsFile() ? btn('migrate-file', '<b>Overzetten naar een bestand op deze computer</b><span>Alleen in Chrome en Edge.</span>', 'choice') : ''}
          ${btn('keep-browser', '<b>Voorlopig zo doorgaan</b><span>Je gegevens blijven onversleuteld in deze browser. Dit kan altijd later nog.</span>', 'choice ghost')}
        </div>`);
    }

    function whereLabel() {
      return ui.where === 'drive' ? 'in je Google Drive' : 'in het bestand dat je koos';
    }

    function viewUnlock() {
      const needsLogin = ui.where === 'drive' && !tokenValid();
      const recovery = ui.useRecovery;
      return card(`<h1>Kluis openen</h1>
        <p class="lead">Je kluis staat ${whereLabel()}.</p>
        ${message()}
        <form data-gform="unlock" novalidate>
          ${
            recovery
              ? '<label class="f"><span>Herstelcode</span><input name="recovery" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="XXXX-XXXX-XXXX-…"></label>'
              : '<label class="f"><span>Wachtwoord</span><input type="password" name="password" autocomplete="current-password" required></label>'
          }
          <div class="btnrow"><button class="btn" type="submit"${ui.busy ? ' disabled' : ''}>${needsLogin ? 'Inloggen bij Google en openen' : 'Openen'}</button>${btn('toggle-recovery', recovery ? 'Toch met wachtwoord' : 'Wachtwoord vergeten? Gebruik de herstelcode', 'ghost')}</div>
        </form>
        <p class="hint">${btn('other-place', 'Andere plek kiezen', 'ghost small')}</p>`);
    }

    function viewCreate() {
      return card(`<h1>${ui.migrating ? 'Kluis maken voor je bestaande gegevens' : 'Een kluis maken'}</h1>
        <p class="lead">Kies een wachtwoord van minstens ${MIN_PASSWORD_LENGTH} tekens. Een lange zin is beter dan een kort moeilijk woord. Dit wachtwoord is de enige sleutel: wij kunnen het niet terughalen.</p>
        ${message()}
        <form data-gform="create" novalidate>
          <label class="f"><span>Wachtwoord</span><input type="password" name="password" autocomplete="new-password" required></label>
          <label class="f"><span>Nog een keer</span><input type="password" name="confirm" autocomplete="new-password" required></label>
          <div class="btnrow"><button class="btn" type="submit"${ui.busy ? ' disabled' : ''}>Kluis maken</button>${btn('back', 'Terug', 'ghost')}</div>
        </form>`);
    }

    function viewRecovery() {
      return card(`<h1>Schrijf je herstelcode op</h1>
        <p class="lead">Met deze code open je de kluis als je je wachtwoord kwijt bent. Je ziet hem maar één keer. Schrijf hem op papier en bewaar hem veilig, niet in dezelfde cloud als je kluis. Zonder wachtwoord én herstelcode zijn je gegevens voorgoed weg.</p>
        <div class="recovery-code" aria-label="Herstelcode">${esc(ui.recovery)}</div>
        ${message()}
        <form data-gform="recovered" novalidate>
          <label class="check"><input type="checkbox" name="written" required><span>Ik heb de herstelcode opgeschreven en veilig bewaard.</span></label>
          <div class="btnrow"><button class="btn" type="submit"${ui.busy ? ' disabled' : ''}>Doorgaan</button></div>
        </form>`);
    }

    function draw() {
      const views = { welcome: viewWelcome, migrate: viewMigrate, unlock: viewUnlock, create: viewCreate, recovery: viewRecovery };
      root.innerHTML = views[ui.view]();
      root.querySelector('input:not([type=checkbox])')?.focus();
    }

    // -----------------------------------------------------------------------------------------
    // Finishing

    function leave() {
      root.hidden = true;
      root.innerHTML = '';
      app.hidden = false;
      resolve();
    }

    function startWith(vault, where, data, extra = {}) {
      const clean = readVaultData(data);
      attachVault(vault, where);
      store.setData(clean);
      writeMode('vault');
      runtime.legacyLeft = hasLegacyData();
      if (extra.rolledBack) state.rolledBack = true;
      leave();
    }

    const driveStorage = () => new GoogleDriveStorage({ getToken: async () => currentToken() });

    // -----------------------------------------------------------------------------------------
    // Actions. The ones that open a pop-up or a file picker do that before anything is awaited.

    async function chooseDrive({ migrating = false } = {}) {
      ui.migrating = migrating;
      ui.initialData = migrating ? readLegacy() : null;
      await loginGoogle();
      ui.where = 'drive';
      const exists = await new VaultStore(driveStorage()).exists();
      if (exists) {
        ui.view = 'unlock';
        ui.notice = migrating ? 'Er staat al een kluis in je Google Drive. Open die eerst. Je gegevens in deze browser blijven bewaard.' : 'Er staat al een kluis in je Google Drive. Open hem met je wachtwoord.';
        ui.migrating = false;
        ui.initialData = null;
      } else {
        ui.view = 'create';
      }
    }

    async function chooseNewFile({ migrating = false } = {}) {
      ui.migrating = migrating;
      ui.initialData = migrating ? readLegacy() : null;
      const handle = await window.showSaveFilePicker({ suggestedName: 'lumika.vault', types: PICKER_TYPES });
      ui.where = 'file';
      ui.pending = { handle };
      ui.view = 'create';
    }

    async function chooseExistingFile() {
      const [handle] = await window.showOpenFilePicker({ types: PICKER_TYPES, multiple: false });
      const storage = new FileHandleStorage(handle);
      await new VaultStore(storage).exists();
      ui.where = 'file';
      ui.pending = { handle };
      ui.view = 'unlock';
      ui.migrating = false;
      ui.initialData = null;
    }

    function readLegacy() {
      try {
        const raw = localStorage.getItem('lumika.data') ?? localStorage.getItem('lumika.v1');
        return parseData(JSON.parse(raw));
      } catch (error) {
        throw new DataError(`De gegevens in deze browser konden niet worden gelezen (${explain(error)}). Maak met de huidige versie een back-up of ga voorlopig door zonder kluis.`);
      }
    }

    async function storageForUnlock() {
      if (ui.where === 'drive') return driveStorage();
      const handle = ui.pending?.handle ?? (await loadFileHandle());
      if (!handle) throw new StorageError('gone', 'Het kluisbestand is niet meer gekoppeld. Kies "Andere plek kiezen" en open het bestand opnieuw.');
      const storage = new FileHandleStorage(handle);
      if (!(await storage.ensurePermission())) throw new StorageError('denied', 'Geen toestemming voor het bestand. Probeer opnieuw en sta toegang toe.');
      ui.pending = { handle };
      return storage;
    }

    async function submitUnlock(form) {
      const credentials = ui.useRecovery ? { recovery: form.elements.recovery.value } : { password: form.elements.password.value };
      if (ui.where === 'drive' && !tokenValid()) await loginGoogle();
      const storage = await storageForUnlock();
      const vault = new VaultStore(storage, { lastSeenRev: ui.where === config?.where ? (config?.lastSeenRev ?? 0) : 0 });
      const { data, rolledBack } = await vault.open(credentials);
      readVaultData(data); // refuse data that cannot be read before anything is changed
      if (ui.where === 'file') await saveFileHandle(ui.pending.handle);
      startWith(vault, ui.where, data, { rolledBack });
    }

    async function submitCreate(form) {
      const password = form.elements.password.value;
      if (password !== form.elements.confirm.value) throw new VaultError('weak-password', 'De twee wachtwoorden zijn niet hetzelfde.');
      let storage;
      if (ui.where === 'drive') {
        if (!tokenValid()) await loginGoogle();
        storage = driveStorage();
      } else {
        storage = new FileHandleStorage(ui.pending.handle);
        if (!(await storage.ensurePermission())) throw new StorageError('denied', 'Geen toestemming voor het bestand.');
      }
      const data = ui.initialData ?? defaultData();
      if (ui.migrating) {
        const outcome = await saveFile(`lumika-back-up-voor-kluis-${new Date().toISOString().slice(0, 10)}.json`, buildBackup(data), 'application/json');
        if (outcome !== 'saved') throw new VaultError('backup', 'De back-up kon niet worden opgeslagen. Er is niets veranderd.');
      }
      const vault = new VaultStore(storage);
      const { recoveryKey } = await vault.create({ password, data });
      // Read the file back with a new session before the unencrypted copy is ever touched.
      const check = await new VaultStore(storage).open({ password });
      if (JSON.stringify(check.data) !== JSON.stringify(data)) throw new VaultError('verify', 'De kluis is gemaakt, maar de controle klopte niet. Er is niets gewist. Probeer het opnieuw of maak een back-up.');
      if (ui.where === 'file') await saveFileHandle(ui.pending.handle);
      ui.pending = { ...ui.pending, vault, data };
      ui.recovery = recoveryKey;
      ui.view = 'recovery';
    }

    function submitRecovered(form) {
      if (!form.elements.written.checked) throw new VaultError('confirm', 'Vink eerst aan dat je de herstelcode hebt opgeschreven.');
      const { vault, data } = ui.pending;
      if (ui.migrating) removeLegacyData();
      ui.recovery = '';
      startWith(vault, ui.where, data);
    }

    const ACTIONS = {
      drive: () => chooseDrive(),
      'migrate-drive': () => chooseDrive({ migrating: true }),
      'file-new': () => chooseNewFile(),
      'migrate-file': () => chooseNewFile({ migrating: true }),
      'file-open': () => chooseExistingFile(),
      demo: () => {
        store.configure({ storage: null, sink: null });
        store.setData(parseData(buildDemoData()));
        leave();
      },
      'keep-browser': () => {
        writeMode('browser');
        store.configure({ storage: window.localStorage });
        store.load();
        leave();
      },
      'toggle-recovery': () => {
        ui.useRecovery = !ui.useRecovery;
        ui.error = '';
      },
      'other-place': async () => {
        await forgetFileHandle();
        ui.view = hasLegacyData() && readMode() !== 'vault' ? 'migrate' : 'welcome';
        ui.notice = '';
        ui.error = '';
      },
      back: () => {
        ui.view = ui.migrating ? 'migrate' : 'welcome';
        ui.migrating = false;
        ui.error = '';
      },
    };

    async function run(task, event) {
      if (ui.busy) return;
      ui.busy = true;
      ui.error = '';
      const pending = task();
      draw();
      try {
        await pending;
      } catch (error) {
        ui.error = explain(error);
      }
      ui.busy = false;
      if (!root.hidden) draw();
      event?.target?.focus?.();
    }

    root.addEventListener('click', (event) => {
      const button = event.target.closest('[data-g]');
      if (!button || !ACTIONS[button.dataset.g]) return;
      run(() => Promise.resolve(ACTIONS[button.dataset.g]()), event);
    });

    root.addEventListener('submit', (event) => {
      const form = event.target.closest('form[data-gform]');
      if (!form) return;
      event.preventDefault();
      const kind = form.dataset.gform;
      const handler = { unlock: submitUnlock, create: submitCreate, recovered: async (f) => submitRecovered(f) }[kind];
      if (handler) run(() => handler(form), event);
    });

    draw();
  });
}
