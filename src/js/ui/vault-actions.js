// Buttons that belong to the vault: logging in again, retrying, loading the other version after a conflict,
// locking, changing the password, a new recovery key, and the automatic lock.

import { buildBackup } from '../store/backup.js';
import { store } from '../store/instance.js';
import { parseData } from '../store/schema.js';
import { MODE_KEY } from '../constants.js';
import { removeLegacyData, writeIdleLockMinutes } from '../vault/config.js';
import { loginGoogle } from '../vault/google-auth.js';
import { lockNow, restartIdleTimer, runtime } from '../vault/session.js';
import { saveFile } from './files.js';
import { render, refreshStatus } from './render.js';
import { state } from './state.js';
import { toast } from './toast.js';

const problem = (error) => toast(error?.message ?? 'Er ging iets mis.');
const stamp = () => new Date().toISOString().slice(0, 10);

const read = (id) => document.getElementById(id)?.value ?? '';

export const VAULT_ACTIONS = {
  /** Called straight from the click, so the Google pop-up is allowed to open. */
  'sync-login': () => {
    loginGoogle()
      .then(() => runtime.saver.resume())
      .then(refreshStatus)
      .catch(problem);
  },
  'sync-retry': () => {
    runtime.saver.resume().then(refreshStatus);
  },
  'sync-backup': async () => {
    const data = runtime.saver.unsaved() ?? store.data;
    const outcome = await saveFile(`lumika-mijn-wijzigingen-${stamp()}.json`, buildBackup(data), 'application/json');
    toast(outcome === 'saved' ? 'Back-up bewaard' : 'De back-up kon niet worden bewaard');
  },
  'sync-reload': async () => {
    try {
      const { data, rolledBack } = await runtime.vault.reload();
      store.setData(parseData(data));
      runtime.saver.discard();
      if (rolledBack) state.rolledBack = true;
      toast('De andere versie is geladen');
      render();
    } catch (error) {
      problem(error);
    }
  },
  'rolled-ok': () => {
    state.rolledBack = false;
    refreshStatus();
  },
  'vault-lock': async () => {
    if (!(await lockNow())) toast('Er zijn nog wijzigingen die niet zijn opgeslagen. Kijk bovenaan wat er aan de hand is.');
  },
  'legacy-wipe': () => {
    state.confirm = 'legacy';
    refreshStatus();
  },
  'legacy-wipe-yes': () => {
    removeLegacyData();
    runtime.legacyLeft = false;
    state.confirm = null;
    toast('De kopie in deze browser is gewist');
    render();
  },
  /** For someone who still keeps unencrypted data in this browser: start the move to a vault. */
  'vault-migrate': () => {
    try {
      localStorage.removeItem(MODE_KEY);
    } catch {
      // the start screen then simply shows again after the reload
    }
    location.reload();
  },
  /** The example data is only in memory: leaving it means choosing a place for real data. */
  'demo-leave': () => location.reload(),
  'vault-idle-save': () => {
    writeIdleLockMinutes(Number(read('vault-idle')));
    restartIdleTimer();
    toast('Opgeslagen');
  },
  'vault-pw-change': async () => {
    const [old, next, again] = [read('vpw-old'), read('vpw-new'), read('vpw-new2')];
    if (next !== again) return toast('De twee nieuwe wachtwoorden zijn niet hetzelfde');
    try {
      await runtime.saver.flush();
      if (runtime.saver.pending) return toast('Er zijn nog wijzigingen die niet zijn opgeslagen. Los dat eerst op.');
      await runtime.vault.verifyPassword(old);
      await runtime.vault.changePassword(next, store.data);
      for (const id of ['vpw-old', 'vpw-new', 'vpw-new2']) document.getElementById(id).value = '';
      toast('Wachtwoord gewijzigd');
    } catch (error) {
      problem(error);
    }
  },
  'vault-recovery-new': async () => {
    try {
      await runtime.saver.flush();
      if (runtime.saver.pending) return toast('Er zijn nog wijzigingen die niet zijn opgeslagen. Los dat eerst op.');
      await runtime.vault.verifyPassword(read('vrc-pw'));
      state.newRecovery = await runtime.vault.renewRecoveryKey(store.data);
      render();
    } catch (error) {
      problem(error);
    }
  },
  'vault-recovery-ok': () => {
    state.newRecovery = '';
    render();
  },
};
