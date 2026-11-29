// Controller of the dashboard: opening the widget panel and switching widgets on or off.

import { loadHidden, saveHidden } from '../store/dashboard-prefs.js';
import { render } from './render.js';
import { state } from './state.js';

export const DASHBOARD_ACTIONS = {
  'widgets-toggle': () => {
    state.widgetsOpen = !state.widgetsOpen;
    render();
  },
  'widgets-default': () => {
    saveHidden([]);
    render();
  },
};

/** A checkbox in the widget panel (data-widget-toggle="id"). */
export function onWidgetToggle(target) {
  const id = target.dataset.widgetToggle;
  const hidden = new Set(loadHidden());
  if (target.checked) hidden.delete(id);
  else hidden.add(id);
  saveHidden([...hidden]);
  render();
}
