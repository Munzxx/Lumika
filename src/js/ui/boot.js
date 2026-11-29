import { today } from '../core/clock.js';
import { autoGenerate } from '../domain/recurring.js';
import { initPhotos } from '../store/photos.js';
import { store } from '../store/instance.js';
import { browserStorage } from '../store/store.js';
import { readMode } from '../vault/config.js';
import { runtime } from '../vault/session.js';
import { registerEvents } from './events.js';
import { runGate } from './gate.js';
import { refreshStatus, render } from './render.js';
import { route } from './router.js';
import { state } from './state.js';

/**
 * Chooses where the data lives, then books due recurring bookings, wires the events and draws the first page.
 * A browser that was already set to keep data in the browser (the way before version 6.0) goes straight on;
 * everyone else first meets the start screen, which unlocks a vault or offers to move old data into one.
 */
export async function boot() {
  runtime.onStatus = () => refreshStatus();
  if (readMode() === 'browser') {
    store.configure({ storage: browserStorage() });
    store.load();
  } else {
    await runGate();
  }
  start();
}

function start() {
  state.corrupt = store.status === 'corrupt';
  if (store.data.setup) {
    const { created, held } = autoGenerate(store.data, today());
    state.held = held;
    if (created > 0) store.save();
  }
  registerEvents();
  route();
  initPhotos().then(() => {
    if (state.route === 'bonnen') render();
  });
}
