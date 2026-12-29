// Phone navigation: a tab bar at the bottom, a "+" button that opens a sheet of ways to add something,
// and a "Meer" sheet with the remaining pages. On wide screens the top bar is used instead; CSS decides.

import { esc } from '../../core/escape.js';
import { enabledModules } from '../../modules/registry.js';

const TABS = [
  ['overzicht', 'Dashboard', '<path d="M3 11l9-8 9 8v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/>'],
  ['verkoop', 'Verkopen', '<path d="M5 4h14v16l-3-2-2 2-2-2-2 2-2-2-3 2z"/><path d="M9 9h6M9 13h6"/>'],
  ['uitgaven', 'Kosten', '<path d="M4 7h16v12H4z"/><path d="M4 7l2-3h12l2 3M9 12h6"/>'],
  ['bank', 'Bank', '<path d="M3 9l9-5 9 5M5 10v8M9.5 10v8M14.5 10v8M19 10v8M3 20h18"/>'],
];
const MORE_ROUTES = ['resultaat', 'balans', 'beginbalans', 'import', 'assistent', 'bonnen', 'terugkerend', 'prive', 'contacten', 'instellingen'];
const LABELS = { resultaat: 'Winst en verlies', balans: 'Balans', beginbalans: 'Beginbalans en btw', import: 'Importeren', assistent: 'Assistent', bonnen: 'Bonnen', terugkerend: 'Terugkerend', prive: 'Privé', contacten: 'Contacten', instellingen: 'Instellingen' };

const icon = (paths) => `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`;

export function tabbar(ctx) {
  const { route } = ctx.state;
  const onTab = TABS.some(([id]) => id === route);
  const tabs = TABS.map(([id, label, paths]) => `<a href="#${id}"${route === id ? ' aria-current="page"' : ''}>${icon(paths)}<span>${label}</span></a>`).join('');
  const more = `<button type="button" data-act="sheet-more"${!onTab || ctx.state.sheet === 'more' ? ' aria-current="page"' : ''}>${icon('<circle cx="5" cy="12" r="1.2"/><circle cx="12" cy="12" r="1.2"/><circle cx="19" cy="12" r="1.2"/>')}<span>Meer</span></button>`;
  return tabs + more;
}

function addSheet() {
  const file = (title, hint, attrs) => `<label class="sheetitem"><span><b>${title}</b><small>${hint}</small></span><input type="file" accept="image/*"${attrs} data-file="receipt" hidden></label>`;
  return `<div class="sheet-back" data-act="sheet-close"></div><div class="sheet-panel" role="dialog" aria-label="Toevoegen">
    ${file('Foto maken', 'Maak een foto van een bon of factuur', ' capture="environment"')}
    ${file('Kies uit galerij', 'Kies een of meer foto\'s uit je galerij', ' multiple')}
    ${file('Bestand uploaden', 'Kies een afbeelding vanaf dit apparaat', ' multiple')}
    <button class="sheetitem" type="button" data-act="goto-form" data-id="uitgaven"><span><b>Uitgave handmatig</b><small>Voer een kostenpost zelf in</small></span></button>
    <button class="sheetitem" type="button" data-act="goto-form" data-id="factuur"><span><b>Factuur maken</b><small>Maak een factuur met regels en PDF</small></span></button>
    <button class="sheetitem" type="button" data-act="goto-form" data-id="verkoop"><span><b>Verkoop handmatig</b><small>Voer een verkoop of factuur zelf in</small></span></button></div>`;
}

function moreSheet(ctx) {
  const { route } = ctx.state;
  const link = (id, label) => `<a class="sheetitem" href="#${id}" data-act="sheet-close"${route === id ? ' aria-current="page"' : ''}><span><b>${esc(label)}</b></span></a>`;
  const modules = enabledModules(ctx.data).filter((m) => m.nav).map((m) => link(m.nav.id, m.nav.label)).join('');
  return `<div class="sheet-back" data-act="sheet-close"></div><div class="sheet-panel" role="dialog" aria-label="Meer">${MORE_ROUTES.map((id) => link(id, LABELS[id])).join('')}${modules}</div>`;
}

export function sheet(ctx) {
  if (ctx.state.sheet === 'add') return addSheet();
  if (ctx.state.sheet === 'more') return moreSheet(ctx);
  return '';
}
