// The top bar on wide screens: the main menu with drop-down groups, the company name, the bell and the
// settings. Only pages that exist are listed. On a phone the bottom tab bar is used instead (see phone-nav.js).

import { esc } from '../../core/escape.js';
import { enabledModules } from '../../modules/registry.js';
import { store } from '../../store/instance.js';
import { chipHtml } from '../sync.js';
import { attentionItems, attentionList } from './attention.js';

/** The menu: a plain link or a group with its pages. Pages of enabled modules get their own entry. */
export function menuModel(ctx) {
  const modules = enabledModules(ctx.data).filter((m) => m.nav);
  return [
    { label: 'Dashboard', route: 'overzicht' },
    { label: 'Facturen', items: [['verkoop', 'Verkopen'], ['factuur', 'Nieuwe factuur']] },
    { label: 'Kosten', items: [['uitgaven', 'Uitgaven'], ['bonnen', 'Bonnen'], ['terugkerend', 'Terugkerend']] },
    ...modules.map((m) => ({ label: m.nav.label, route: m.nav.id })),
    { label: 'Bank', items: [['bank', 'Transacties'], ['prive', 'Privé']] },
    { label: 'Importeren', route: 'import' },
    { label: 'Rapporten', items: [['resultaat', 'Winst en verlies'], ['balans', 'Balans'], ['beginbalans', 'Beginbalans en btw']] },
    { label: 'Contacten', route: 'contacten' },
  ];
}

const chevron = '<svg viewBox="0 0 12 12" width="10" height="10" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2.5 4.5l3.5 3.5 3.5-3.5"/></svg>';

export function mainMenu(ctx) {
  const { route } = ctx.state;
  return menuModel(ctx)
    .map((entry) => {
      if (entry.route) return `<a href="#${entry.route}"${route === entry.route ? ' aria-current="page"' : ''}>${esc(entry.label)}</a>`;
      const active = entry.items.some(([id]) => id === route);
      const links = entry.items.map(([id, label]) => `<a href="#${id}"${route === id ? ' aria-current="page"' : ''}>${esc(label)}</a>`).join('');
      return `<details class="dd"><summary${active ? ' aria-current="page"' : ''}>${esc(entry.label)}${chevron}</summary><div class="ddmenu">${links}</div></details>`;
    })
    .join('');
}

const bellIcon = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 17V11a6 6 0 1 1 12 0v6l1.5 2h-15z"/><path d="M10 21h4"/></svg>';
const sparkIcon = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10 4l1.8 4.6L16.5 10l-4.7 1.4L10 16l-1.8-4.6L3.5 10l4.7-1.4z"/><path d="M18 14l.9 2.1L21 17l-2.1.9L18 20l-.9-2.1L15 17l2.1-.9z"/></svg>';
const lockIcon = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg>';
const gearIcon = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="3"/><path d="M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3M5.3 5.3l2.1 2.1M16.6 16.6l2.1 2.1M18.7 5.3l-2.1 2.1M7.4 16.6l-2.1 2.1"/></svg>';

export function topRight(ctx) {
  const items = attentionItems(ctx);
  const name = ctx.data.company.name;
  const lock = store.mode === 'vault' ? `<button class="iconlink" type="button" data-act="vault-lock" aria-label="Vergrendelen" title="Vergrendelen" style="background:none;border:0;cursor:pointer;color:inherit">${lockIcon}</button>` : '';
  return `${name ? `<span class="who" title="${esc(name)}">${esc(name)}</span>` : ''}${chipHtml()}${lock}
    <details class="dd bell"><summary aria-label="Meldingen${items.length ? `, ${items.length}` : ''}">${bellIcon}${items.length ? `<span class="badge">${items.length}</span>` : ''}</summary><div class="ddmenu right wide"><b class="ddtitle">Meldingen</b>${attentionList(items)}</div></details>
    <a class="iconlink" href="#assistent" aria-label="Assistent" title="Assistent"${ctx.state.route === 'assistent' ? ' aria-current="page"' : ''}>${sparkIcon}</a>
    <a class="iconlink" href="#instellingen" aria-label="Instellingen"${ctx.state.route === 'instellingen' ? ' aria-current="page"' : ''}>${gearIcon}</a>`;
}
