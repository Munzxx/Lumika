// The settings card about where the data is kept and how it is protected.

import { esc } from '../../core/escape.js';
import { store } from '../../store/instance.js';
import { readIdleLockMinutes } from '../../vault/config.js';
import { runtime } from '../../vault/session.js';
import { MIN_PASSWORD_LENGTH } from '../../vault/vault.js';
import { state } from '../state.js';

const IDLE_CHOICES = [[5, '5 minuten'], [15, '15 minuten'], [30, '30 minuten'], [60, '1 uur'], [0, 'nooit']];

export function vaultSettings() {
  if (store.mode === 'memory') {
    return '<section class="card"><h2>Opslag</h2><p class="hint">Je bekijkt voorbeeldgegevens. Er wordt niets bewaard: sluit je dit tabblad, dan zijn ze weg.</p><div class="btnrow"><button class="btn" type="button" data-act="demo-leave">Stoppen en een kluis kiezen</button></div></section>';
  }
  if (store.mode === 'browser') {
    return '<section class="card"><h2>Opslag en beveiliging</h2><p class="hint">Je gegevens staan nu onversleuteld in deze browser. Wis je de browsergegevens of gebruik je een andere computer of telefoon, dan zie je niets. Een versleutelde kluis (Google Drive of een bestand) beschermt je gegevens met een wachtwoord en werkt ook op je telefoon.</p><div class="btnrow"><button class="btn" type="button" data-act="vault-migrate">Overzetten naar een kluis</button></div></section>';
  }
  const where = runtime.where === 'drive' ? 'in een verborgen map van je Google Drive' : 'in een bestand op deze computer';
  const idle = readIdleLockMinutes();
  const options = IDLE_CHOICES.map(([minutes, label]) => `<option value="${minutes}"${minutes === idle ? ' selected' : ''}>${label}</option>`).join('');
  const recovery = state.newRecovery
    ? `<div class="banner warn" role="alert"><span><b>Je nieuwe herstelcode.</b> Schrijf hem nu op; hij wordt maar één keer getoond. De oude code werkt niet meer.</span></div><div class="recovery-code" style="margin:10px 0">${esc(state.newRecovery)}</div><div class="btnrow"><button class="btn" type="button" data-act="vault-recovery-ok">Ik heb hem opgeschreven</button></div>`
    : '';
  return `<section class="card"><h2>Opslag en beveiliging</h2>
    <p class="hint">Je gegevens staan versleuteld ${where}. Zonder je wachtwoord of herstelcode kan niemand ze lezen, ook wij niet.</p>
    <div class="btnrow"><button class="btn" type="button" data-act="vault-lock">Nu vergrendelen</button></div>
    <div class="form" style="border:0;padding:0;margin-top:14px"><label class="f"><span>Automatisch vergrendelen na</span><select id="vault-idle">${options}</select></label></div>
    <div class="btnrow"><button class="btn ghost" type="button" data-act="vault-idle-save">Bewaar keuze</button></div>
    <h3 style="margin-top:18px">Wachtwoord wijzigen</h3>
    <div class="form" style="border:0;padding:0">
      <label class="f"><span>Huidig wachtwoord</span><input type="password" id="vpw-old" autocomplete="current-password"></label>
      <label class="f"><span>Nieuw wachtwoord (minstens ${MIN_PASSWORD_LENGTH} tekens)</span><input type="password" id="vpw-new" autocomplete="new-password"></label>
      <label class="f"><span>Nieuw wachtwoord nog een keer</span><input type="password" id="vpw-new2" autocomplete="new-password"></label></div>
    <div class="btnrow"><button class="btn" type="button" data-act="vault-pw-change">Wachtwoord wijzigen</button></div>
    <h3 style="margin-top:18px">Nieuwe herstelcode</h3>
    <p class="hint">Maak een nieuwe code als de oude is gezien door iemand anders of kwijt is. De oude code werkt daarna niet meer.</p>
    ${recovery}
    <div class="form" style="border:0;padding:0"><label class="f"><span>Je wachtwoord ter bevestiging</span><input type="password" id="vrc-pw" autocomplete="current-password"></label></div>
    <div class="btnrow"><button class="btn ghost" type="button" data-act="vault-recovery-new">Nieuwe herstelcode maken</button></div></section>`;
}
