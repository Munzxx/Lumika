import { APP_VERSION } from '../../constants.js';
import { formatDate, todayIso } from '../../core/dates.js';
import { esc } from '../../core/escape.js';
import { allModules } from '../../modules/registry.js';
import { summarize } from '../../store/schema.js';
import { checkField, head } from '../components/html.js';
import { vaultSettings } from './vault-settings.js';
import { store } from '../../store/instance.js';

export function modulesList(selected) {
  return `<div class="mods">${allModules()
    .map((m) => `<label><input type="checkbox" name="mod_${m.id}"${selected[m.id] ? ' checked' : ''}><span><b>${esc(m.label)}</b><small>${esc(m.description)}</small></span></label>`)
    .join('')}</div>`;
}

const photoCount = (photos) => Object.keys(photos ?? {}).length;
const megabytes = (bytes) => `${Math.max(1, Math.round(bytes / 1_000_000))} MB`;

export function viewSettings(ctx) {
  const c = ctx.data.company;
  const lastBackup = c.lastBackup ? formatDate(todayIso(new Date(c.lastBackup))) : 'nog nooit';
  const restore = ctx.state.restore
    ? `<div class="banner warn" role="alert"><span>Deze back-up bevat ${summarize(ctx.state.restore).entries} boekingen${photoCount(ctx.state.restorePhotos) ? ` en ${photoCount(ctx.state.restorePhotos)} foto's` : ''} en vervangt alles wat je nu in Lumika hebt.</span><span class="btnrow"><button class="btn" type="button" data-act="restore-yes">Vervang mijn gegevens</button><button class="btn ghost" type="button" data-act="restore-no">Annuleren</button></span></div>`
    : '';
  const wipe =
    ctx.state.confirm === 'wipe'
      ? '<div class="btnrow"><button class="btn danger" type="button" data-act="wipe-yes">Ja, wis alles</button><button class="btn ghost" type="button" data-act="del-no">Annuleren</button></div>'
      : '<div class="btnrow"><button class="btn ghost" type="button" data-act="wipe">Alles wissen</button></div>';
  return `${head(ctx, 'Instellingen', false)}
    <form class="card" data-form="settings" novalidate><h2>Bedrijf</h2><div class="form" style="border:0;padding:0">
    <label class="f span2"><span>Bedrijfsnaam</span><input name="name" maxlength="120" value="${esc(c.name)}" autocomplete="off"></label>
    <label class="f"><span>KvK-nummer</span><input name="kvk" maxlength="40" value="${esc(c.kvk)}" autocomplete="off"></label>
    <label class="f"><span>Btw-nummer</span><input name="btw" maxlength="40" value="${esc(c.btw)}" autocomplete="off"></label>
    <label class="f span2"><span>Straat en huisnummer</span><input name="street" maxlength="120" value="${esc(c.street)}" autocomplete="off"></label>
    <label class="f"><span>Postcode en plaats</span><input name="city" maxlength="80" value="${esc(c.city)}" autocomplete="off"></label>
    <label class="f"><span>E-mailadres</span><input name="email" maxlength="120" value="${esc(c.email)}" autocomplete="off"></label>
    <label class="f"><span>Telefoonnummer (voor op de factuur)</span><input name="phone" maxlength="40" value="${esc(c.phone)}" autocomplete="off"></label>
    <label class="f span2"><span>IBAN (voor op de factuur)</span><input name="iban" maxlength="40" value="${esc(c.iban)}" autocomplete="off"></label>
    <label class="f span2"><span>Tekst onderaan elke factuur (mag leeg)</span><input name="invoiceNote" maxlength="300" value="${esc(c.invoiceNote)}" autocomplete="off"></label>
    <label class="f"><span>Betaaltermijn (dagen)</span><input type="number" name="payDays" min="0" max="365" step="1" value="${c.payDays}"></label>
    <label class="f"><span>Belasting opzij zetten (% van winst)</span><input type="number" name="reservePct" min="0" max="100" step="1" value="${c.reservePct}"></label>
    ${checkField('Ik pas de kleineondernemersregeling (KOR) toe en reken geen btw', 'kor', c.kor, true)}
    ${checkField('Geef verkopen automatisch een oplopend factuurnummer', 'autoNumber', c.autoNumber, true)}</div>
    <h2>Modules</h2>${modulesList(c.modules)}<p class="hint">Gegevens van een uitgeschakelde module blijven bewaard, maar tellen niet meer mee.</p>
    <p class="err" role="alert" hidden></p><div class="btnrow"><button class="btn" type="submit">Opslaan</button></div></form>
    <section class="card"><h2>Logo op je facturen</h2>${c.logo ? `<div class="logoprev"><img src="${esc(c.logo)}" alt="Je logo"></div>` : '<p class="hint">Je hebt nog geen logo. Het komt linksboven op de factuur. Een JPEG of PNG is goed, Lumika maakt het zelf klein.</p>'}
    <div class="btnrow"><label class="btn${c.logo ? ' ghost' : ''}" style="display:inline-flex;align-items:center;cursor:pointer">${c.logo ? 'Ander logo kiezen' : 'Logo kiezen'}<input type="file" accept="image/*" data-file="logo" hidden></label>${c.logo ? '<button class="btn ghost" type="button" data-act="logo-del">Logo verwijderen</button>' : ''}</div></section>
    ${restore}
    ${vaultSettings()}
    <section class="card"><h2>Je gegevens</h2><p class="hint">${store.mode === 'vault' ? 'Je gegevens staan in je kluis. Een back-up als los bestand is een extra zekerheid.' : 'Lumika bewaart alles in deze browser op dit apparaat, niet op een server. Wis je de browsergegevens of gebruik je een ander apparaat, dan zie je niets. Maak daarom regelmatig een back-up.'} Laatste back-up: ${lastBackup}.</p>
    ${ctx.data.receipts.length ? `<label class="check inline"><input type="checkbox" id="bk-photos" checked><span>Foto's van bonnen meenemen (${ctx.data.receipts.length}, ongeveer ${megabytes(ctx.data.receipts.reduce((sum, r) => sum + r.size, 0) * 1.34)}). Zonder foto's blijft het bestand klein, maar de foto's staan dan alleen nog in deze browser.</span></label>` : ''}
    <div class="btnrow"><button class="btn" type="button" data-act="backup">Back-up maken</button><label class="btn ghost" style="display:inline-flex;align-items:center;cursor:pointer">Back-up terugzetten<input type="file" accept=".json,application/json" data-file="restore" hidden></label><button class="btn ghost" type="button" data-act="csv">Exporteer ${ctx.year} als CSV</button></div></section>
    <section class="card"><h2>Alles wissen</h2><p class="hint">${store.mode === 'vault' ? 'Maakt je kluis leeg: alle boekingen en instellingen verdwijnen. Het wachtwoord en de herstelcode blijven. Maak eerst een back-up.' : 'Verwijdert al je gegevens uit deze browser. Maak eerst een back-up.'}</p>${wipe}</section>
    <p class="hint">Lumika ${esc(APP_VERSION)}</p>`;
}
