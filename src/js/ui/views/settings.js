import { APP_VERSION } from '../../constants.js';
import { formatDate, todayIso, yearOf } from '../../core/dates.js';
import { esc } from '../../core/escape.js';
import { allModules } from '../../modules/registry.js';
import { summarize } from '../../store/schema.js';
import { invoiceModel, isInvoice } from '../../domain/invoice.js';
import { defaultMail } from '../../domain/mail.js';
import { nextInvoiceNumber } from '../../domain/numbering.js';
import { paymentText } from '../../domain/invoice.js';
import { INVOICE_FIELDS, MAIL_FIELDS } from '../../domain/templates.js';
import { checkField, head } from '../components/html.js';
import { TEXT_DEFAULTS } from '../settings.js';
import { vaultSettings } from './vault-settings.js';
import { store } from '../../store/instance.js';

export function modulesList(selected) {
  return `<div class="mods">${allModules()
    .map((m) => `<label><input type="checkbox" name="mod_${m.id}"${selected[m.id] ? ' checked' : ''}><span><b>${esc(m.label)}</b><small>${esc(m.description)}</small></span></label>`)
    .join('')}</div>`;
}

const photoCount = (photos) => Object.keys(photos ?? {}).length;
const megabytes = (bytes) => `${Math.max(1, Math.round(bytes / 1_000_000))} MB`;

/** The sections of the settings, in the order of the menu. A group has a title and its own pages. */
const MENU = [
  { id: 'bedrijf', label: 'Bedrijf' },
  { group: 'Facturen', items: [{ id: 'nummering', label: 'Nummering en betaaltermijn' }, { id: 'teksten', label: 'Teksten op de factuur' }, { id: 'mail', label: 'E-mail met factuur' }, { id: 'huisstijl', label: 'Logo' }] },
  { id: 'boekhouding', label: 'Boekhouding' },
  { id: 'gegevens', label: 'Gegevens en opslag' },
];
const PAGES = MENU.flatMap((item) => item.items ?? [item]).map((item) => item.id);

function menu(current) {
  const link = (item, sub = false) => `<a href="#instellingen/${item.id}"${sub ? ' class="sub"' : ''}${item.id === current ? ' aria-current="page"' : ''}>${item.label}</a>`;
  return `<nav class="setnav" aria-label="Instellingen">${MENU.map((item) => (item.group ? `<span class="setgroup">${item.group}</span>${item.items.map((one) => link(one, true)).join('')}` : link(item))).join('')}</nav>`;
}

const sectionForm = (section, inner) =>
  `<form class="card" data-form="settings" novalidate><input type="hidden" name="section" value="${section}">${inner}<p class="err" role="alert" hidden></p><div class="btnrow"><button class="btn" type="submit">Opslaan</button></div></form>`;
const grid = (inner) => `<div class="form" style="border:0;padding:0">${inner}</div>`;
const input = (label, name, value, { span2 = false, max = 120, type = 'text', extra = '' } = {}) =>
  `<label class="f${span2 ? ' span2' : ''}"><span>${label}</span><input${type === 'text' ? '' : ` type="${type}"`} name="${name}" maxlength="${max}" value="${esc(value)}" autocomplete="off"${extra}></label>`;
const area = (label, name, value, rows, max) =>
  `<label class="f span2"><span>${label}</span><textarea name="${name}" rows="${rows}" maxlength="${max}" data-tpl>${esc(value)}</textarea></label>`;

/** Buttons that put a fill-in field into the text, and what each field means. */
function fieldHelp(fields) {
  const chips = fields.map(([name, label]) => `<button class="btn ghost small" type="button" data-act="tpl-insert" data-id="${name}" title="${esc(label)}">{${name}}</button>`).join('');
  const legend = fields.map(([name, label]) => `<li><code>{${name}}</code> ${esc(label)}</li>`).join('');
  return `<div class="tplhelp"><span class="muted sm">Invulvelden, klik om er een in te voegen waar je cursor staat:</span><div class="btnrow">${chips}</div><details><summary>Wat betekenen de invulvelden?</summary><ul>${legend}</ul></details></div>`;
}

const restoreDefault = (field) => `<button class="link" type="button" data-act="tpl-default" data-id="${field}">Standaardtekst terugzetten</button>`;

/** The most recent invoice, shown as unpaid, to preview the texts with. */
function sampleModel(ctx) {
  const latest = [...ctx.data.entries].filter(isInvoice).sort((a, b) => (a.date < b.date ? 1 : -1))[0];
  return latest ? { ...invoiceModel(ctx.data, latest), paid: false, paidDate: '' } : null;
}

const preview = (title, lines) => `<div class="tplpreview"><b>${title}</b>${lines.map((l) => `<p>${esc(l).replace(/\n/g, '<br>')}</p>`).join('')}</div>`;
const noSample = '<p class="hint">Zodra je een factuur hebt gemaakt, zie je hier hoe de tekst er bij die factuur uitziet.</p>';

const SECTIONS = {
  bedrijf: (ctx) => {
    const c = ctx.data.company;
    return sectionForm('bedrijf', `<h2>Bedrijf</h2>${grid(`${input('Bedrijfsnaam', 'name', c.name, { span2: true })}
      ${input('KvK-nummer', 'kvk', c.kvk, { max: 40 })}${input('Btw-nummer', 'btw', c.btw, { max: 40 })}
      ${input('Straat en huisnummer', 'street', c.street, { span2: true })}${input('Postcode en plaats', 'city', c.city, { max: 80 })}
      ${input('E-mailadres', 'email', c.email)}${input('Telefoonnummer (voor op de factuur)', 'phone', c.phone, { max: 40 })}
      ${input('IBAN (voor op de factuur)', 'iban', c.iban, { span2: true, max: 40 })}`)}`);
  },

  nummering: (ctx) => {
    const c = ctx.data.company;
    const year = yearOf(ctx.today);
    const next = nextInvoiceNumber(ctx.data, year);
    return sectionForm('nummering', `<h2>Nummering en betaaltermijn</h2>${grid(`${input('Betaaltermijn (dagen)', 'payDays', c.payDays, { type: 'number', extra: ' min="0" max="365" step="1"' })}
      ${checkField('Geef verkopen automatisch een oplopend factuurnummer', 'autoNumber', c.autoNumber, true)}
      ${input('Opmaak van het factuurnummer', 'numberFormat', c.numberFormat, { max: 30 })}
      ${input('Aantal cijfers van het volgnummer', 'numberDigits', c.numberDigits, { type: 'number', extra: ' min="1" max="8" step="1"' })}
      ${input('Eerstvolgende nummer minstens (mag leeg)', 'numberStart', c.numberStartYear === year ? c.numberStart : '', { type: 'number', extra: ' min="1" step="1" placeholder="Bijvoorbeeld 27"' })}`)}
      <p class="hint">Schrijf de opmaak met <code>{jaar}</code> (het jaar met vier cijfers) en <code>{nr}</code> (het volgnummer), bijvoorbeeld <code>{jaar}-{nr}</code> of <code>F{nr}</code>. Verder mogen letters, cijfers en . - _ / in het nummer. Het volgnummer telt per jaar op als je <code>{jaar}</code> gebruikt, anders blijft het doortellen.</p>
      <p class="hint">Stap je van een ander programma over en wil je bij een bepaald nummer verder, vul dat dan hierboven in. Dit geldt alleen voor dit jaar. Veranderen van opmaak laat de nummers die je al hebt staan, maar Lumika telt alleen nummers in de nieuwe opmaak mee.</p>
      <p class="hint"><b>Het volgende nummer wordt: ${esc(next)}</b></p>`);
  },

  teksten: (ctx) => {
    const c = ctx.data.company;
    const sample = sampleModel(ctx);
    return sectionForm('teksten', `<h2>Teksten op de factuur</h2>
      ${area('Betaaltekst onderaan de factuur', 'payText', c.payText || TEXT_DEFAULTS.payText, 4, 600)}
      ${fieldHelp(INVOICE_FIELDS)}<div class="btnrow">${restoreDefault('payText')}</div>
      <p class="hint">Laat je de standaardtekst staan, dan past Lumika hem zelf aan, bijvoorbeeld als je IBAN ontbreekt. Bij een betaalde factuur staat altijd dat hij betaald is.</p>
      ${sample ? preview(`Zo ziet het eruit bij factuur ${sample.number}`, [paymentText(sample, formatDate)]) : noSample}
      ${grid(`${input('Extra tekst onderaan elke factuur (mag leeg)', 'invoiceNote', c.invoiceNote, { span2: true, max: 300 })}`)}
      ${area('Tekst bij de KOR (mag leeg: Lumika gebruikt dan zijn eigen tekst)', 'korText', c.korText, 2, 300)}
      ${area('Tekst bij een factuur met 0% btw, zonder KOR (mag leeg), bijvoorbeeld "Btw verlegd"', 'zeroText', c.zeroText, 2, 300)}
      <p class="hint">De KOR-tekst komt op elke factuur zolang je de KOR toepast. De tekst bij 0% btw komt alleen op facturen waar je 0% of vrijgesteld koos.</p>`);
  },

  mail: (ctx) => {
    const c = ctx.data.company;
    const sample = sampleModel(ctx);
    const mail = sample ? defaultMail(sample) : null;
    return sectionForm('mail', `<h2>E-mail met factuur</h2>
      ${grid(`${input('Onderwerp', 'mailSubject', c.mailSubject || TEXT_DEFAULTS.mailSubject, { span2: true, max: 200, extra: ' data-tpl' })}`)}
      ${area('Tekst van de mail', 'mailBody', c.mailBody || TEXT_DEFAULTS.mailBody, 10, 3000)}
      ${fieldHelp(MAIL_FIELDS)}<div class="btnrow">${restoreDefault('mailSubject')}${restoreDefault('mailBody')}</div>
      <p class="hint">Dit is wat Lumika invult in het mailvenster. Je kunt het daar per factuur nog aanpassen voordat je op Versturen klikt.</p>
      ${mail ? preview(`Zo ziet de mail eruit bij factuur ${sample.number}`, [`Onderwerp: ${mail.subject}`, mail.body]) : noSample}`);
  },

  huisstijl: (ctx) => {
    const c = ctx.data.company;
    return `<section class="card"><h2>Logo op je facturen</h2>${c.logo ? `<div class="logoprev"><img src="${esc(c.logo)}" alt="Je logo"></div>` : '<p class="hint">Je hebt nog geen logo. Het komt linksboven op de factuur. Een JPEG of PNG is goed, Lumika maakt het zelf klein.</p>'}
    <div class="btnrow"><label class="btn${c.logo ? ' ghost' : ''}" style="display:inline-flex;align-items:center;cursor:pointer">${c.logo ? 'Ander logo kiezen' : 'Logo kiezen'}<input type="file" accept="image/*" data-file="logo" hidden></label>${c.logo ? '<button class="btn ghost" type="button" data-act="logo-del">Logo verwijderen</button>' : ''}</div></section>`;
  },

  boekhouding: (ctx) => {
    const c = ctx.data.company;
    return sectionForm('boekhouding', `<h2>Boekhouding</h2>${grid(`${input('Belasting opzij zetten (% van winst)', 'reservePct', c.reservePct, { type: 'number', extra: ' min="0" max="100" step="1"' })}
      ${checkField('Ik pas de kleineondernemersregeling (KOR) toe en reken geen btw', 'kor', c.kor, true)}`)}
      <h2>Modules</h2>${modulesList(c.modules)}<p class="hint">Gegevens van een uitgeschakelde module blijven bewaard, maar tellen niet meer mee.</p>`);
  },

  gegevens: (ctx) => {
    const c = ctx.data.company;
    const lastBackup = c.lastBackup ? formatDate(todayIso(new Date(c.lastBackup))) : 'nog nooit';
    const restore = ctx.state.restore
      ? `<div class="banner warn" role="alert"><span>Deze back-up bevat ${summarize(ctx.state.restore).entries} boekingen${photoCount(ctx.state.restorePhotos) ? ` en ${photoCount(ctx.state.restorePhotos)} foto's` : ''} en vervangt alles wat je nu in Lumika hebt.</span><span class="btnrow"><button class="btn" type="button" data-act="restore-yes">Vervang mijn gegevens</button><button class="btn ghost" type="button" data-act="restore-no">Annuleren</button></span></div>`
      : '';
    const wipe =
      ctx.state.confirm === 'wipe'
        ? '<div class="btnrow"><button class="btn danger" type="button" data-act="wipe-yes">Ja, wis alles</button><button class="btn ghost" type="button" data-act="del-no">Annuleren</button></div>'
        : '<div class="btnrow"><button class="btn ghost" type="button" data-act="wipe">Alles wissen</button></div>';
    return `${restore}${vaultSettings()}
    <section class="card"><h2>Je gegevens</h2><p class="hint">${store.mode === 'vault' ? 'Je gegevens staan in je kluis. Een back-up als los bestand is een extra zekerheid.' : 'Lumika bewaart alles in deze browser op dit apparaat, niet op een server. Wis je de browsergegevens of gebruik je een ander apparaat, dan zie je niets. Maak daarom regelmatig een back-up.'} Laatste back-up: ${lastBackup}.</p>
    ${ctx.data.receipts.length ? `<label class="check inline"><input type="checkbox" id="bk-photos" checked><span>Foto's van bonnen meenemen (${ctx.data.receipts.length}, ongeveer ${megabytes(ctx.data.receipts.reduce((sum, r) => sum + r.size, 0) * 1.34)}). Zonder foto's blijft het bestand klein, maar de foto's staan dan alleen nog in deze browser.</span></label>` : ''}
    <div class="btnrow"><button class="btn" type="button" data-act="backup">Back-up maken</button><label class="btn ghost" style="display:inline-flex;align-items:center;cursor:pointer">Back-up terugzetten<input type="file" accept=".json,application/json" data-file="restore" hidden></label><button class="btn ghost" type="button" data-act="csv">Exporteer ${ctx.year} als CSV</button></div></section>
    <section class="card"><h2>Alles wissen</h2><p class="hint">${store.mode === 'vault' ? 'Maakt je kluis leeg: alle boekingen en instellingen verdwijnen. Het wachtwoord en de herstelcode blijven. Maak eerst een back-up.' : 'Verwijdert al je gegevens uit deze browser. Maak eerst een back-up.'}</p>${wipe}</section>`;
  },
};

export function viewSettings(ctx) {
  const page = PAGES.includes(ctx.state.param) ? ctx.state.param : 'bedrijf';
  return `${head(ctx, 'Instellingen', false)}<div class="setlayout">${menu(page)}<div class="setbody">${SECTIONS[page](ctx)}<p class="hint">Lumika ${esc(APP_VERSION)}</p></div></div>`;
}
