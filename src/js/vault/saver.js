// Saves the vault in the background. The app calls `queue(data)` after every change; this waits a moment so
// a burst of changes becomes one save, and it never loses what has not been saved yet: when saving fails the
// data stays in memory and the state says why.
//
// phase: 'idle' nothing to save | 'dirty' a save is planned | 'saving' | 'offline' | 'auth' the Google login
// ran out | 'conflict' the file changed on another device | 'error' something else went wrong

import { ConflictError, StorageError } from './storage/errors.js';

const RETRY_OFFLINE_MS = 10_000;
const RETRY_ERROR_MS = 30_000;

// Wrapped in functions: a browser's setTimeout throws "Illegal invocation" when it is called as a method of another object.
const BROWSER_TIMERS = { set: (fn, ms) => setTimeout(fn, ms), clear: (id) => clearTimeout(id) };

export function createSaver(vaultStore, { delayMs = 1500, timers = BROWSER_TIMERS } = {}) {
  let latest = null;
  let seq = 0; // counts changes, so a change during a save is not mistaken for saved
  let timer = null;
  let running = null;
  const listeners = new Set();
  const state = { phase: 'idle', message: '', lastSavedAt: 0 };

  function set(phase, message = '') {
    state.phase = phase;
    state.message = message;
    for (const listener of listeners) listener({ ...state });
  }

  const clear = () => {
    if (timer !== null) timers.clear(timer);
    timer = null;
  };
  const schedule = (ms) => {
    clear();
    timer = timers.set(() => {
      timer = null;
      flush();
    }, ms);
  };

  async function run() {
    while (latest !== null && state.phase !== 'conflict') {
      const startedAt = seq;
      const data = latest;
      set('saving');
      try {
        await vaultStore.save(data);
        state.lastSavedAt = Date.now();
        if (startedAt === seq) {
          latest = null;
          set('idle');
        }
      } catch (error) {
        if (error instanceof ConflictError) {
          set('conflict', error.message);
        } else if (error instanceof StorageError && error.code === 'auth') {
          set('auth', error.message);
        } else if (error instanceof StorageError && error.code === 'offline') {
          set('offline', error.message);
          schedule(RETRY_OFFLINE_MS);
        } else {
          set('error', error?.message ?? 'Opslaan mislukt.');
          if (!(error instanceof StorageError) || error.code === 'failed') schedule(RETRY_ERROR_MS);
        }
        return;
      }
    }
  }

  /** Saves now (or as soon as the save in progress is done). Resolves when there is nothing left or a problem stopped it. */
  function flush() {
    clear();
    if (latest === null) return Promise.resolve();
    if (running) return running;
    running = run().finally(() => {
      running = null;
    });
    return running;
  }

  return {
    get state() {
      return { ...state };
    },
    get pending() {
      return latest !== null;
    },
    onChange(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    /** Called by the store after every change. */
    queue(data) {
      latest = data;
      seq += 1;
      // Until the person has logged in again or chosen what to do about a conflict, nothing is tried.
      if (state.phase === 'conflict' || state.phase === 'auth') return;
      if (state.phase !== 'saving') set('dirty');
      schedule(delayMs);
    },
    flush,
    /** After a new login or when the connection is back: try again. */
    resume() {
      if (state.phase === 'conflict') return Promise.resolve();
      return flush();
    },
    /** After the person reloaded the other device's version: what was in memory is gone, so nothing is pending. */
    discard() {
      clear();
      latest = null;
      set('idle');
    },
    /** The unsaved data, for a back-up before it is discarded. */
    unsaved() {
      return latest;
    },
    stop() {
      clear();
    },
  };
}
