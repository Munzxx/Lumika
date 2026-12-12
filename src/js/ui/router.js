import { store } from '../store/instance.js';
import { isRouteAvailable, render } from './render.js';
import { resetTransient, state } from './state.js';

/** Reads the page from the URL hash (#verkoop, or #factuurweergave/ID with an item after the slash) and draws it. Unknown pages fall back to the overview. */
export function route() {
  const [wanted, param = ''] = location.hash.replace('#', '').split('/');
  const next = isRouteAvailable(store.data, wanted) ? wanted : 'overzicht';
  if (next !== state.route) resetTransient();
  state.route = next;
  state.param = next === wanted ? param : '';
  render();
}
