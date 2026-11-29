import { BASE_CATEGORIES } from '../../constants.js';
import { formatDate, todayIso } from '../../core/dates.js';
import { esc } from '../../core/escape.js';
import { formatMoney } from '../../core/money.js';
import { isOpen, receiptDay, suggestExpenses } from '../../domain/receipts.js';
import { categoriesFor } from '../../modules/registry.js';
import { photosPersistent } from '../../store/photos.js';
import { dateField, head, moneyField, opt, selectField, textField } from '../components/html.js';

const FILTERS = [['open', 'Open'], ['linked', 'Gekoppeld'], ['all', 'Alle']];

export const entryLabel = (e) => `${formatDate(e.date)} · ${e.party || e.desc || 'Uitgave'} · ${formatMoney(e.amount)}`;
const receiptTitle = (r) => r.name || `Bon van ${formatDate(todayIso(new Date(r.createdAt)))}`;

/** The three ways to add photos: camera, gallery, files. `entryId` links the new receipts to an expense. */
export function addButtons(entryId = '') {
  const attr = entryId ? ` data-for="${esc(entryId)}"` : '';
  const input = (extra) => `<input type="file" accept="image/*"${extra} data-file="receipt"${attr} hidden>`;
  return `<span class="btnrow">
    <label class="btn">Foto maken${input(' capture="environment"')}</label>
    <label class="btn ghost">Uit galerij${input(' multiple')}</label>
    <label class="btn ghost">Bestand kiezen${input(' multiple')}</label></span>`;
}

/** A small "add photo" link for a table row: choose a photo, it is linked to that expense. */
export function addPhotoLink(entryId) {
  return `<label class="link addphoto">+ foto<input type="file" accept="image/*" multiple data-file="receipt" data-for="${esc(entryId)}" hidden></label>`;
}

function editForm(ctx, receipt) {
  return `<form class="form" data-form="rcpt" novalidate>
    ${textField('Naam (optioneel)', 'name', receipt.name, { placeholder: 'Bijv. Lunch met klant' })}
    ${textField('Van wie', 'party', receipt.party, { list: 'dl-party' })}
    ${dateField('Datum op de bon', 'date', receipt.date ?? '')}
    ${moneyField('Bedrag op de bon (€, incl. btw)', 'amount', receipt.amount)}
    ${textField('Notitie', 'note', receipt.note, { span2: true })}
    <p class="err" role="alert" hidden></p><div class="actions"><button class="btn" type="submit">Opslaan</button><button class="btn ghost" type="button" data-act="cancel">Annuleren</button></div></form>`;
}

function linkForms(ctx, receipt) {
  const { data } = ctx;
  const taken = new Set(data.receipts.filter((r) => r.entryId).map((r) => r.entryId));
  const free = data.entries.filter((e) => e.type === 'exp' && !taken.has(e.id)).sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
  const suggestions = suggestExpenses(data.entries, data.receipts, receipt);
  const suggested = suggestions.length
    ? `<div class="suggest"><span class="sub">Past bij:</span>${suggestions.map((e) => `<button class="btn" type="button" data-act="rlink" data-id="${esc(receipt.id)}" data-entry="${esc(e.id)}">Koppel aan ${esc(entryLabel(e))}</button>`).join('')}</div>`
    : receipt.amount
      ? '<p class="hint">Geen uitgave met exact dit bedrag rond deze datum gevonden.</p>'
      : '<p class="hint">Vul het bedrag en de datum van de bon in (Wijzig), dan zoekt Lumika de bijbehorende uitgave.</p>';
  const select = free.length
    ? `<form class="form" data-form="rlink" novalidate><input type="hidden" name="rid" value="${esc(receipt.id)}">
        ${selectField('Koppel aan een bestaande uitgave', 'entry', opt([['', 'Kies een uitgave...'], ...free.slice(0, 200).map((e) => [e.id, entryLabel(e)])], ''))}
        <p class="err" role="alert" hidden></p><div class="actions"><button class="btn" type="submit">Koppelen</button></div></form>`
    : '<p class="hint">Alle uitgaven hebben al een bon.</p>';
  const book = `<form class="form" data-form="rbook" novalidate><input type="hidden" name="rid" value="${esc(receipt.id)}">
      ${textField('Van wie', 'party', receipt.party, { list: 'dl-party' })}
      ${dateField('Datum', 'date', receiptDay(receipt))}
      ${moneyField('Bedrag (€, incl. btw)', 'amount', receipt.amount)}
      ${selectField('Soort', 'cat', opt(categoriesFor(data, BASE_CATEGORIES).map((c) => [c, c]), 'Overig'))}
      ${textField('Omschrijving', 'desc', '', { span2: true })}
      <p class="err" role="alert" hidden></p><div class="actions"><button class="btn" type="submit">Boek als uitgave</button></div></form>`;
  return `<details class="more"><summary>Koppelen of boeken</summary>${suggested}${select}<h3 class="sm">Nog geen uitgave? Boek de bon hier</h3>${book}</details>`;
}

function card(ctx, receipt) {
  const { data, state } = ctx;
  const entry = receipt.entryId ? data.entries.find((e) => e.id === receipt.entryId) : null;
  const facts = [
    receipt.party && esc(receipt.party),
    receipt.date && formatDate(receipt.date),
    receipt.amount && formatMoney(receipt.amount),
  ].filter(Boolean);
  const status = entry
    ? `<span class="tag ok">Gekoppeld</span><span class="sub">${esc(entryLabel(entry))}</span>`
    : '<span class="tag">Open</span>';
  const confirm =
    state.confirm === receipt.id
      ? `<span class="muted sm">Bon en foto verwijderen?</span><button class="link danger" type="button" data-act="del-yes" data-id="${esc(receipt.id)}">Ja, verwijder</button><button class="link" type="button" data-act="del-no">Nee</button>`
      : `<button class="link" type="button" data-act="edit" data-id="${esc(receipt.id)}">Wijzig</button>${entry ? `<button class="link" type="button" data-act="runlink" data-id="${esc(receipt.id)}">Ontkoppel</button>` : ''}<button class="link danger" type="button" data-act="del" data-id="${esc(receipt.id)}">Verwijder</button>`;
  const body = state.edit === receipt.id ? editForm(ctx, receipt) : isOpen(receipt) ? linkForms(ctx, receipt) : '';
  return `<li class="rcard"><div class="rtop"><button class="thumb" type="button" data-act="photo-open" data-id="${esc(receipt.id)}" aria-label="Foto groter bekijken"><img data-photo="${esc(receipt.id)}" alt="Foto van de bon" loading="lazy"></button>
    <div class="rinfo"><b>${esc(receiptTitle(receipt))}</b>${facts.length ? `<span class="sub">${facts.join(' · ')}</span>` : '<span class="sub">Nog geen gegevens ingevuld</span>'}${status}${receipt.note ? `<span class="sub">${esc(receipt.note)}</span>` : ''}</div></div>
    <div class="ract">${confirm}</div>${body}</li>`;
}

export function lightbox(ctx) {
  const receipt = ctx.data.receipts.find((r) => r.id === ctx.state.lightbox);
  if (!receipt) return '';
  return `<div class="lightbox" role="dialog" aria-modal="true" aria-label="Foto van de bon" data-act="photo-close"><button class="btn lbclose" type="button" data-act="photo-close">Sluiten</button><img data-photo="${esc(receipt.id)}" alt="Foto van de bon"></div>`;
}

export function viewReceipts(ctx) {
  const { data, state } = ctx;
  const byEntry = state.receiptEntry ? data.receipts.filter((r) => r.entryId === state.receiptEntry) : null;
  const counts = { open: data.receipts.filter(isOpen).length, linked: data.receipts.filter((r) => !isOpen(r)).length, all: data.receipts.length };
  const filter = state.receiptFilter;
  const list = byEntry ?? data.receipts.filter((r) => (filter === 'all' ? true : filter === 'linked' ? !isOpen(r) : isOpen(r)));
  list.sort((a, b) => b.createdAt - a.createdAt);
  const chips = FILTERS.map(([id, label]) => `<button type="button" data-act="rfilter" data-f="${id}" aria-pressed="${!byEntry && filter === id}">${label} (${counts[id]})</button>`).join('');
  const entry = byEntry ? data.entries.find((e) => e.id === state.receiptEntry) : null;
  const scope = byEntry ? `<p class="hint">Bonnen bij ${esc(entry ? entryLabel(entry) : 'deze uitgave')}. <button class="link" type="button" data-act="rfilter" data-f="open">Toon alle bonnen</button></p>` : '';
  const warn = photosPersistent() ? '' : '<div class="banner warn" role="status"><span>Je browser bewaart hier geen foto\'s blijvend (bijvoorbeeld in een privévenster). Ze zijn alleen zichtbaar zolang je dit tabblad open houdt.</span></div>';
  const empty = list.length ? '' : `<p class="hint">${data.receipts.length ? 'Geen bonnen in deze lijst.' : 'Nog geen bonnen. Maak een foto van een bon of factuur met de knoppen hierboven.'}</p>`;
  return `${head(ctx, 'Bonnen', false)}<p class="lead">Maak een foto van een bon en koppel die later aan de afschrijving of uitgave. De foto blijft in deze browser en gaat mee in je back-up.</p><p class="hint">Bewaar het papieren origineel voorlopig ook. Volgens de MKB Servicedesk vervangt een scan de papieren bon of factuur niet, omdat de Belastingdienst de echtheid moet kunnen controleren.</p>${warn}${addButtons()}
    <div class="seg" role="group" aria-label="Filter">${chips}</div>${scope}${empty}<ul class="rlist">${list.map((r) => card(ctx, r)).join('')}</ul>`;
}
