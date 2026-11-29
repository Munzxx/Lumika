// What the person sees about saving: a small chip in the top bar and banners when something needs attention.
// Pure HTML builders; the buttons are handled in vault-actions.js.

import { esc } from '../core/escape.js';
import { store } from '../store/instance.js';
import { runtime } from '../vault/session.js';
import { state } from './state.js';

const CHIPS = {
  idle: ['Opgeslagen', 'ok'],
  dirty: ['Opslaan…', ''],
  saving: ['Opslaan…', ''],
  offline: ['Offline', 'warn'],
  auth: ['Inloggen nodig', 'warn'],
  conflict: ['Gewijzigd elders', 'bad'],
  error: ['Niet opgeslagen', 'bad'],
};

/** {text, level} for the top bar, or null when no vault is in use. */
export function syncChip() {
  if (store.mode !== 'vault' || !runtime.saver) return null;
  const [text, level] = CHIPS[runtime.saver.state.phase] ?? CHIPS.idle;
  return { text, level };
}

export function chipHtml() {
  const chip = syncChip();
  return chip ? `<span class="syncchip ${chip.level}" id="syncchip" role="status">${esc(chip.text)}</span>` : '';
}

/** Banners about saving, about an older copy, and about a leftover unencrypted copy in this browser. */
export function syncBanners() {
  if (store.mode !== 'vault' || !runtime.saver) return '';
  const { phase, message } = runtime.saver.state;
  let html = '';
  if (phase === 'auth') {
    html += '<div class="banner warn" role="alert"><span>Je Google-login is verlopen. Je wijzigingen zijn nog niet opgeslagen; ze blijven in deze pagina staan zolang je hem niet sluit.</span><button class="btn" type="button" data-act="sync-login">Opnieuw inloggen</button></div>';
  } else if (phase === 'offline') {
    html += '<div class="banner warn" role="status"><span>Geen verbinding. Je wijzigingen worden opgeslagen zodra je weer online bent.</span><button class="btn ghost" type="button" data-act="sync-retry">Nu proberen</button></div>';
  } else if (phase === 'conflict') {
    html += '<div class="banner bad" role="alert"><span>Er is op een ander apparaat iets gewijzigd in je kluis. Jouw laatste wijzigingen zijn daarom nog niet opgeslagen en er is niets overschreven. Bewaar ze eerst als back-up als je ze wilt houden, en laad dan de andere versie.</span><span class="btnrow"><button class="btn ghost" type="button" data-act="sync-backup">Mijn wijzigingen als back-up bewaren</button><button class="btn" type="button" data-act="sync-reload">Andere versie laden</button></span></div>';
  } else if (phase === 'error') {
    html += `<div class="banner bad" role="alert"><span>${esc(message || 'Opslaan is niet gelukt.')} Je wijzigingen staan nog in deze pagina.</span><button class="btn ghost" type="button" data-act="sync-retry">Opnieuw proberen</button></div>`;
  }
  if (state.rolledBack) {
    html += '<div class="banner warn" role="alert"><span>Let op: deze kluis is ouder dan wat je eerder op dit apparaat zag. Iemand kan een oud bestand hebben teruggezet, of een andere versie is per ongeluk teruggekomen. Controleer je gegevens.</span><button class="btn ghost" type="button" data-act="rolled-ok">Begrepen</button></div>';
  }
  if (runtime.legacyLeft) {
    const ask =
      state.confirm === 'legacy'
        ? '<span class="btnrow"><button class="btn danger" type="button" data-act="legacy-wipe-yes">Ja, wis de kopie in deze browser</button><button class="btn ghost" type="button" data-act="del-no">Nee</button></span>'
        : '<button class="btn ghost" type="button" data-act="legacy-wipe">Wis die kopie</button>';
    html += `<div class="banner info" role="status"><span>Er staat nog een onversleutelde kopie van je gegevens in deze browser. Wis die als je kluis klopt.</span>${ask}</div>`;
  }
  return html;
}
