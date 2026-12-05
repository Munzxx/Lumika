// Controller of the dashboard: opening the widget panel and switching widgets on or off.

import { loadGroups, loadHidden, saveGroups, saveHidden } from '../store/dashboard-prefs.js';
import { render } from './render.js';
import { state } from './state.js';

export const GROUP_ACTIONS = {
  /** Opens or closes a dashboard group; the button says whether it is open right now. */
  'group-toggle': (id, button) => {
    const groups = loadGroups();
    const wasOpen = button.getAttribute('aria-expanded') === 'true';
    saveGroups({ ...groups, [id]: !wasOpen });
    render();
  },
};

export const DASHBOARD_ACTIONS = {
  'widgets-toggle': () => {
    state.widgetsOpen = !state.widgetsOpen;
    render();
  },
  ...GROUP_ACTIONS,
  'widgets-default': () => {
    saveHidden([]);
    saveGroups({});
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
