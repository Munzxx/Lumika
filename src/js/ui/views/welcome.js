import { store } from '../../store/instance.js';
import { modulesList } from './settings.js';

export const LOGO = '<svg viewBox="0 0 32 32" aria-hidden="true"><circle cx="16" cy="16" r="7" fill="var(--lamp)"/><g stroke="var(--brand)" stroke-width="2.4" stroke-linecap="round"><path d="M16 2.5v4M16 25.5v4M2.5 16h4M25.5 16h4M6.4 6.4l2.8 2.8M22.8 22.8l2.8 2.8M25.6 6.4l-2.8 2.8M9.2 22.8l-2.8 2.8"/></g></svg>';

export function viewWelcome() {
  return `<div class="welcome"><div class="logo">${LOGO}<span>Lumika</span></div>
    <h1>Boekhouden voor kleine ondernemers</h1>
    <p class="lead">Verkoop, uitgaven, btw en uren op één plek. Kies wat bij jouw bedrijf past. Je gegevens staan versleuteld op een plek die jij kiest, niet op een server van ons.</p>
    <form class="card" data-form="welcome" novalidate>
    <label class="f"><span>Bedrijfsnaam</span><input name="name" maxlength="120" autocomplete="off" placeholder="Bijv. Studio Jansen"></label>
    <div class="f"><span>Pas je de kleineondernemersregeling (KOR) toe?</span><div class="radios"><label><input type="radio" name="kor" value="no" checked> Nee, ik reken btw</label><label><input type="radio" name="kor" value="yes"> Ja, geen btw</label></div><p class="hint">Met de KOR reken je geen btw door zolang je omzet onder € 20.000 per jaar blijft.</p></div>
    <div class="f"><span>Modules</span>${modulesList({})}</div>
    <p class="err" role="alert" hidden></p>
    <div class="btnrow"><button class="btn" type="submit">Beginnen</button>${store.mode === 'browser' ? '<button class="btn ghost" type="button" data-act="demo">Bekijk met voorbeeldgegevens</button>' : ''}<label class="btn ghost" style="display:inline-flex;align-items:center;cursor:pointer">Back-up terugzetten<input type="file" accept=".json,application/json" data-file="restore" hidden></label></div></form>
    <p class="hint">Lumika helpt je met de administratie en is geen vervanging van een boekhouder of belastingadviseur. Controleer de btw-cijfers voordat je aangifte doet.</p></div>`;
}
