// The dashboard: a grid of widgets and a panel to choose which ones to show.

import { esc } from '../../core/escape.js';
import { head } from '../components/html.js';
import { availableWidgets, GROUPS, moduleWidgets } from './widgets.js';
import { loadGroups, loadHidden } from '../../store/dashboard-prefs.js';

const chevron = '<svg viewBox="0 0 12 12" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2.5 4.5l3.5 3.5 3.5-3.5"/></svg>';

function widgetPanel(ctx, all, hidden) {
  const boxes = all.map((w) => `<label class="f check"><input type="checkbox" data-widget-toggle="${esc(w.id)}"${hidden.has(w.id) ? '' : ' checked'}><span>${esc(w.title)}</span></label>`).join('');
  return `<section class="panel widgetmenu" aria-label="Widgets kiezen"><div class="panel-head"><h2>Widgets</h2><span class="btnrow"><button class="btn ghost small" type="button" data-act="widgets-default">Standaard instellen</button><button class="btn small" type="button" data-act="widgets-toggle">Klaar</button></span></div><p class="hint">Kies wat je op je dashboard wilt zien. Dit geldt alleen voor deze browser.</p><div class="widgetboxes">${boxes}</div></section>`;
}

export function viewDashboard(ctx) {
  const all = availableWidgets(ctx.data);
  const hidden = new Set(loadHidden());
  const open = ctx.state.widgetsOpen;
  const actions = `<button class="btn" type="button" data-act="goto-form" data-id="verkoop">Nieuwe verkoop</button><button class="btn" type="button" data-act="goto-form" data-id="uitgaven">Nieuwe uitgave</button><button class="btn ghost" type="button" data-act="widgets-toggle" aria-expanded="${open}">Widgets</button>`;
  const modIds = new Set(moduleWidgets(ctx.data).map((w) => w.id));
  const choices = loadGroups();
  const html = (list) => list.filter((w) => !hidden.has(w.id)).map((w) => w.render(ctx)).join('');
  const groups = GROUPS.map((group) => {
    const members = all.filter((w) => w.group === group.id);
    const cards = html(members.filter((w) => !modIds.has(w.id)));
    const mods = html(members.filter((w) => modIds.has(w.id)));
    if (!cards && !mods) return '';
    const isOpen = choices[group.id] ?? group.open;
    return `<section class="dgroup" data-group="${group.id}" data-open="${isOpen}"><button class="dghead" type="button" data-act="group-toggle" data-id="${group.id}" aria-expanded="${isOpen}"><span class="chev${isOpen ? ' open' : ''}">${chevron}</span><h2>${esc(group.title)}</h2></button><div class="dgbody">${cards ? `<div class="wgrid">${cards}</div>` : ''}${mods ? `<div class="modgrid">${mods}</div>` : ''}</div></section>`;
  }).join('');
  const empty = !groups ? '<p class="hint">Je hebt alle widgets uitgezet. Kies er een paar met de knop Widgets.</p>' : '';
  return `${head(ctx, 'Dashboard', true, actions)}${open ? widgetPanel(ctx, all, hidden) : ''}${groups}${empty}`;
}
