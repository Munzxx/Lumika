// The running vault: which vault the app is using, its background saver, and the safety nets around it
// (warn before leaving with unsaved changes, save when the tab is hidden, retry when the connection is back,
// lock after a period of inactivity).

import { store } from '../store/instance.js';
import { readIdleLockMinutes, writeVaultConfig } from './config.js';
import { forgetToken } from './google-auth.js';
import { createSaver } from './saver.js';

export const runtime = { where: null, vault: null, saver: null, onStatus: null, legacyLeft: false };

let idleTimer = null;
let wired = false;

/** Locks the vault: saves what is pending, forgets the keys and the Google token and reloads the page. */
export async function lockNow() {
  if (!runtime.saver) return false;
  await runtime.saver.flush();
  if (runtime.saver.pending) return false; // something could not be saved; never throw it away silently
  forgetToken();
  globalThis.location.reload();
  return true;
}

export function restartIdleTimer() {
  clearTimeout(idleTimer);
  idleTimer = null;
  const minutes = readIdleLockMinutes();
  if (!runtime.saver || minutes === 0) return;
  idleTimer = setTimeout(async () => {
    if (!(await lockNow())) idleTimer = setTimeout(restartIdleTimer, 60_000); // try again in a minute
  }, minutes * 60_000);
}

function wireBrowser() {
  if (wired) return;
  wired = true;
  globalThis.addEventListener('beforeunload', (event) => {
    if (runtime.saver && (runtime.saver.pending || runtime.saver.state.phase === 'saving')) {
      event.preventDefault();
      event.returnValue = '';
    }
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') runtime.saver?.flush();
  });
  globalThis.addEventListener('online', () => {
    if (runtime.saver?.state.phase === 'offline') runtime.saver.resume();
  });
  for (const name of ['pointerdown', 'keydown', 'touchstart']) document.addEventListener(name, restartIdleTimer, { passive: true });
}

/** Makes an opened or created vault the place the app saves to. */
export function attachVault(vault, where) {
  const saver = createSaver(vault);
  runtime.where = where;
  runtime.vault = vault;
  runtime.saver = saver;
  store.configure({ storage: null, sink: saver });
  saver.onChange((state) => {
    if (state.phase === 'idle') writeVaultConfig({ where, lastSeenRev: vault.lastSeenRev });
    runtime.onStatus?.(state);
  });
  writeVaultConfig({ where, lastSeenRev: vault.lastSeenRev });
  wireBrowser();
  restartIdleTimer();
}
