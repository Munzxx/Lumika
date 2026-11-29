import { $ } from './dom.js';
import { state } from './state.js';

const TOAST_MS = 4000;

export function toast(message) {
  const element = $('#toast');
  element.textContent = message;
  element.hidden = false;
  clearTimeout(state.toastTimer);
  state.toastTimer = setTimeout(() => {
    element.hidden = true;
  }, TOAST_MS);
}
