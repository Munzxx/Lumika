// The Bank page: every imported transaction in one list, with filters, and the window to link a
// transaction to an expense or to sales, mark it "overig", or set it apart as private.

import { BASE_CATEGORIES } from '../../constants.js';
import { formatDate } from '../../core/dates.js';
import { esc } from '../../core/escape.js';
import { formatMoney } from '../../core/money.js';
import {
  countByStatus,
  expenseDifference,
  filterBankLines,
  findLine,
  periodRange,
  salesDifference,
  saleGross,
  STATUS_FILTERS,
  suggestExpensesFor,
  unlinkedExpenses,
  unlinkedSales,
  vatPaymentOf,
} from '../../domain/bank-lines.js';
import { daysBetween } from '../../domain/import/dates.js';
import { rankReceipts } from '../../domain/receipts.js';
import { categoriesFor } from '../../modules/registry.js';
import { head, opt, vatOptions } from '../components/html.js';
import { filterAmount } from '../transactions.js';
import { entryLabel } from './receipts.js';

const PERIODS = [
  ['all', 'Alle perioden'],
  ['quarter', 'Dit kwartaal'],
  ['lastquarter', 'Vorig kwartaal'],
  ['year', 'Dit jaar'],
  ['lastyear', 'Vorig jaar'],
  ['custom', 'Zelf kiezen'],
];
const REASONS = ['Overboeking tussen eigen rekeningen', 'Betaling vanuit Mollie of Shopify', 'Verificatiebetaling', 'Terugbetaling', 'Storting of opname zonder boeking'];
const MODAL_LIST_LIMIT = 60;

const money = (cents) => `<span class="mono${cents < 0 ? ' neg' : ''}">${formatMoney(cents)}</span>`;

/** Status of a line as a tag plus a short explanation of what it is linked to. */
function statusCell(ctx, line) {
  const { data } = ctx;
  if (line.status === 'open') return '<span class="tag">Niet gekoppeld</span>';
  if (line.status === 'private') return `<span class="tag">Privé</span>${line.note ? `<span class="sub">${esc(line.note)}</span>` : ''}`;
  if (line.status === 'other' && vatPaymentOf(data, line)) return `<span class="tag">Btw</span><span class="sub">${esc(line.note)}</span>`;
  if (line.status === 'other') return `<span class="tag">Overig</span><span class="sub">${esc(line.note)}</span>`;
  if (line.amount < 0) {
    const expense = data.entries.find((e) => e.id === line.entryIds[0]);
    const diff = expenseDifference(data, line);
    return `<span class="tag ok">Gekoppeld</span><span class="sub">${esc(expense ? `Uitgave: ${expense.party || expense.desc}` : 'Uitgave')}</span>${diff ? `<span class="sub warn">Het bankbedrag wijkt ${formatMoney(Math.abs(diff))} af van de uitgave</span>` : ''}`;
  }
  const names = line.entryIds.map((id) => data.entries.find((e) => e.id === id)?.party || 'Verkoop');
  const diff = salesDifference(data, line);
  return `<span class="tag ok">Gekoppeld</span><span class="sub">${esc(line.entryIds.length === 1 ? `Verkoop: ${names[0]}` : `${line.entryIds.length} verkopen`)}</span>${diff ? `<span class="sub warn">Verschil met de verkopen: ${formatMoney(diff)}</span>` : ''}`;
}

function lineRow(ctx, line) {
  const title = line.name || line.desc || 'Banktransactie';
  const sub = line.name && line.desc ? `<span class="sub">${esc(line.desc)}</span>` : '';
  return `<li class="txrow" data-status="${line.status}">
    <span class="txdate">${formatDate(line.date)}</span>
    <div class="txmain"><b>${esc(title)}</b>${sub}</div>
    <div class="txstatus">${statusCell(ctx, line)}</div>
    <span class="txamt">${money(line.amount)}</span>
    <button class="btn${line.status === 'open' ? '' : ' ghost'} small" type="button" data-act="tx-open" data-id="${esc(line.id)}">${line.status === 'open' ? 'Koppelen' : 'Wijzig'}</button></li>`;
}

function filterBar(ctx) {
  const { tx } = ctx.state;
  const counts = countByStatus(ctx.data);
  const chips = STATUS_FILTERS.map(([key, label]) => `<button type="button" data-act="tx-status" data-f="${key}" aria-pressed="${tx.status === key}">${label} (${counts[key]})</button>`).join('');
  const custom =
    tx.period === 'custom'
      ? `<label class="f"><span>Van</span><input type="date" data-tx="from" value="${esc(tx.from)}"></label><label class="f"><span>Tot en met</span><input type="date" data-tx="to" value="${esc(tx.to)}"></label>`
      : '';
  return `<div class="txfilters">
    <label class="f grow"><span>Zoeken</span><input type="search" data-tx="q" value="${esc(tx.q)}" placeholder="Naam, omschrijving of bedrag" autocomplete="off"></label>
    <label class="f"><span>Periode</span><select data-tx="period">${opt(PERIODS, tx.period)}</select></label>${custom}
    <label class="f amt"><span>Bedrag van</span><input type="text" inputmode="decimal" data-tx="min" value="${esc(tx.min)}" placeholder="0,00" autocomplete="off"></label>
    <label class="f amt"><span>tot</span><input type="text" inputmode="decimal" data-tx="max" value="${esc(tx.max)}" placeholder="0,00" autocomplete="off"></label></div>
    <div class="seg" role="group" aria-label="Status">${chips}</div>`;
}

export function viewBank(ctx) {
  const { data, state, today } = ctx;
  const { tx } = state;
  const [from, to] = tx.period === 'custom' ? [tx.from || null, tx.to || null] : periodRange(tx.period, today);
  const lines = filterBankLines(data, { q: tx.q, from, to, status: tx.status, min: filterAmount(tx.min), max: filterAmount(tx.max) });
  const shown = lines.slice(0, tx.limit);
  const filtered = tx.q || tx.status !== 'all' || tx.period !== 'all' || tx.min || tx.max;
  const importBtn = '<a class="btn" href="#import">Bankbestand importeren</a>';
  let body;
  if (!data.bankLines.length) {
    body = `<div class="card"><b>Nog geen banktransacties</b><p class="hint">Importeer het CSV-bestand van je zakelijke rekening, of haal je transacties op met de bankkoppeling. Ze blijven daarna hier staan, en je koppelt ze aan een uitgave of verkoop.</p><div class="btnrow">${importBtn}</div></div>`;
  } else if (!lines.length) {
    body = `<p class="hint">Geen transacties met deze filters. <button class="link" type="button" data-act="tx-reset">Filters wissen</button></p>`;
  } else {
    const net = lines.reduce((sum, l) => sum + l.amount, 0);
    body = `<ul class="txlist">${shown.map((l) => lineRow(ctx, l)).join('')}</ul>
      ${lines.length > shown.length ? `<div class="btnrow"><button class="btn ghost" type="button" data-act="tx-more">Toon meer (${lines.length - shown.length} nog)</button></div>` : ''}
      <p class="sumline"><span>${lines.length} ${lines.length === 1 ? 'transactie' : 'transacties'}${filtered ? ' met deze filters' : ''}</span><span>Saldo van deze lijst ${money(net)}</span>${filtered ? '<button class="link" type="button" data-act="tx-reset">Filters wissen</button>' : ''}</p>`;
  }
  const open = countByStatus(data).open;
  const lead = open
    ? `<b>${open}</b> ${open === 1 ? 'transactie moet' : 'transacties moeten'} nog worden gekoppeld.`
    : data.bankLines.length
      ? 'Alle transacties zijn gekoppeld of uitgelegd.'
      : '';
  return `${head(ctx, 'Bank', false, importBtn)}${lead ? `<p class="lead">${lead}</p>` : ''}${data.bankLines.length ? filterBar(ctx) : ''}${body}${modal(ctx)}`;
}

// ---------------------------------------------------------------------------------------------
// The window

const matches = (text, q) => !q || text.toLowerCase().includes(q.toLowerCase());
const byCloseness = (line) => (a, b) => Math.abs(daysBetween(a.date, line.date)) - Math.abs(daysBetween(b.date, line.date));

function currentStatus(ctx, line) {
  if (line.status === 'open') return '';
  const removes = line.status === 'private' ? ' De privé-boeking die daarvoor is gemaakt wordt verwijderd.' : '';
  return `<div class="curstatus"><span>${statusCell(ctx, line)}</span><button class="btn ghost small" type="button" data-act="tx-unlink">Koppeling verwijderen</button></div>${removes ? `<p class="hint">${removes.trim()}</p>` : ''}`;
}

function expenseTab(ctx, line, modal) {
  const { data } = ctx;
  const draft = modal.draft;
  const suggested = suggestExpensesFor(data, line);
  const suggestHtml = suggested.length
    ? `<div class="suggest"><span class="sub">Past bij dit bedrag en deze datum:</span>${suggested.map((e) => `<button class="btn" type="button" data-act="tx-link-exp" data-entry="${esc(e.id)}">Koppel aan ${esc(entryLabel(e))}</button>`).join('')}</div>`
    : '<p class="hint">Geen bestaande uitgave met precies dit bedrag binnen 7 dagen. Zoek hieronder zelf, of boek een nieuwe uitgave.</p>';
  const free = unlinkedExpenses(data)
    .filter((e) => matches(`${e.party} ${e.desc} ${e.cat} ${formatMoney(e.amount)}`, modal.q))
    .sort((a, b) => Math.abs(a.amount + line.amount) - Math.abs(b.amount + line.amount) || byCloseness(line)(a, b)); // same amount first, then nearest date
  const rows = free
    .slice(0, MODAL_LIST_LIMIT)
    .map((e) => {
      const diff = e.amount - -line.amount;
      return `<li><span class="grow"><b>${esc(e.party || e.desc || 'Uitgave')}</b><span class="sub">${formatDate(e.date)} · ${esc(e.cat)}${e.desc ? ` · ${esc(e.desc)}` : ''}</span></span><span class="mono">${formatMoney(e.amount)}</span>${diff ? `<span class="tag">${diff > 0 ? '+' : '−'}${formatMoney(Math.abs(diff))}</span>` : ''}<button class="btn ghost small" type="button" data-act="tx-link-exp" data-entry="${esc(e.id)}">Koppel</button></li>`;
    })
    .join('');
  const list = free.length
    ? `<ul class="picklist">${rows}</ul>${free.length > MODAL_LIST_LIMIT ? `<p class="hint">De ${MODAL_LIST_LIMIT} dichtstbijzijnde uitgaven worden getoond. Zoek om er meer te vinden.</p>` : ''}`
    : `<p class="hint">${modal.q ? 'Geen uitgaven gevonden.' : 'Alle uitgaven zijn al aan een transactie gekoppeld.'}</p>`;

  const categories = categoriesFor(data, BASE_CATEGORIES);
  const cat = draft.cat ?? 'Overig';
  if (!categories.includes(cat)) categories.push(cat);
  const receipts = rankReceipts(data.receipts, { amount: -line.amount, date: line.date });
  const receiptOptions = [['', 'Geen bon'], ...receipts.map((r) => [r.id, [formatDate(r.date || ''), r.amount ? formatMoney(r.amount) : 'bedrag onbekend', r.party || r.name || 'Bon'].filter(Boolean).join(' · ')])];
  const photo = (label, attrs, cls = 'btn ghost') => `<label class="${cls}">${label}<input type="file" accept="image/*"${attrs} data-file="receipt" data-tx-photo hidden></label>`;
  const form = modal.form
    ? `<form class="form" data-form="txexp" novalidate>
        <p class="full hint">Het bedrag van de bank, ${formatMoney(-line.amount)}, wordt het bedrag van de uitgave. ${data.company.kor ? '' : 'Lumika rekent met 21% btw; kies hieronder een ander tarief als dat niet klopt.'}</p>
        <label class="f"><span>Aan wie betaald</span><input name="party" data-draft maxlength="120" list="dl-party" value="${esc(draft.party ?? line.name)}" autocomplete="off"></label>
        <label class="f"><span>Omschrijving</span><input name="desc" data-draft maxlength="300" value="${esc(draft.desc ?? line.desc)}" autocomplete="off"></label>
        <label class="f"><span>Soort</span><select name="cat" data-draft>${opt(categories.map((c) => [c, c]), cat)}</select></label>
        ${data.company.kor ? '' : `<label class="f"><span>Btw in dit bedrag</span><select name="vatRate" data-draft>${vatOptions(Number(draft.vatRate ?? 21))}</select></label>`}
        <label class="f span2"><span>Bon of factuur koppelen</span><select name="receipt" data-draft>${opt(receiptOptions, draft.receipt ?? '')}</select></label>
        <div class="full btnrow">${photo('Foto maken', ' capture="environment"')}${photo('Foto uit galerij', ' multiple')}</div>
        <p class="err" role="alert" hidden></p><div class="actions"><button class="btn" type="submit">Boek en koppel</button><button class="btn ghost" type="button" data-act="tx-newexp">Annuleren</button></div></form>`
    : '<div class="btnrow"><button class="btn ghost" type="button" data-act="tx-newexp">+ Nieuwe uitgave of bon</button></div>';
  return `${suggestHtml}${form}<label class="f"><span>Bestaande uitgave zoeken</span><input type="search" data-tx="mq" value="${esc(modal.q)}" placeholder="Leverancier, omschrijving of bedrag" autocomplete="off"></label>${list}`;
}

function salesTab(ctx, line, modal) {
  const { data } = ctx;
  const sel = new Set(modal.sel);
  const free = unlinkedSales(data).filter((s) => sel.has(s.id) || matches(`${s.party} ${s.desc} ${s.number} ${formatMoney(saleGross(data, s))}`, modal.q));
  free.sort((a, b) => (sel.has(b.id) ? 1 : 0) - (sel.has(a.id) ? 1 : 0) || byCloseness(line)(a, b));
  const chosen = modal.sel.map((id) => data.entries.find((e) => e.id === id)).filter(Boolean);
  const total = chosen.reduce((sum, s) => sum + saleGross(data, s), 0);
  const diff = line.amount - total;
  const rows = free
    .slice(0, MODAL_LIST_LIMIT)
    .map((s) => `<li><label class="pickrow"><input type="checkbox" data-tx-sale="${esc(s.id)}"${sel.has(s.id) ? ' checked' : ''}><span class="grow"><b>${esc(s.party || s.desc || 'Verkoop')}</b><span class="sub">${formatDate(s.date)}${s.number ? ` · ${esc(s.number)}` : ''}${s.desc ? ` · ${esc(s.desc)}` : ''}</span></span><span class="mono">${formatMoney(saleGross(data, s))}</span></label></li>`)
    .join('');
  const summary = `<div class="sums"><span>Bank <b>${formatMoney(line.amount)}</b></span><span>Gekozen <b>${formatMoney(total)}</b></span><span class="${diff === 0 ? 'okc' : 'warn'}">Verschil <b>${formatMoney(diff)}</b></span></div>`;
  const note = diff !== 0 && chosen.length ? '<p class="hint warn">Het bedrag van de bank en de verkopen verschilt. Dat kan door betaalkosten of een terugbetaling komen. Je kunt toch koppelen; het verschil blijft zichtbaar.</p>' : '';
  return `<p class="hint">Geld dat binnenkomt wordt nooit automatisch omzet. Koppel het aan één of meer verkopen die al in Lumika staan (bij een webshop komen die uit je Shopify-bestellingen). Een gekoppelde verkoop staat daarna als betaald.</p>
    <label class="f"><span>Verkoop zoeken</span><input type="search" data-tx="mq" value="${esc(modal.q)}" placeholder="Klant, omschrijving, nummer of bedrag" autocomplete="off"></label>
    ${free.length ? `<ul class="picklist">${rows}</ul>` : `<p class="hint">${modal.q ? 'Geen verkopen gevonden.' : 'Er zijn geen verkopen zonder koppeling. Importeer eerst je Shopify-bestellingen of voeg een verkoop toe.'}</p>`}
    ${summary}${note}<div class="btnrow"><button class="btn" type="button" data-act="tx-link-sales"${chosen.length ? '' : ' disabled'}>Koppel ${chosen.length ? `${chosen.length} ${chosen.length === 1 ? 'verkoop' : 'verkopen'}` : 'verkopen'}</button></div>`;
}

function otherTab(line, modal) {
  return `<form class="form" data-form="txother" novalidate>
    <p class="full hint">Kies dit voor een regel die geen uitgave of verkoop is, bijvoorbeeld een overboeking tussen eigen rekeningen of een uitbetaling van Mollie. Schrijf kort op waarom, dan weet je het later nog.</p>
    <label class="f full"><span>Reden</span><input name="note" data-draft maxlength="120" list="dl-reason" value="${esc(modal.draft.note ?? (line.status === 'other' ? line.note : ''))}" autocomplete="off" placeholder="Bijv. Overboeking tussen eigen rekeningen"></label>
    <datalist id="dl-reason">${REASONS.map((r) => `<option value="${esc(r)}">`).join('')}</datalist>
    <p class="err" role="alert" hidden></p><div class="actions"><button class="btn" type="submit">Markeer als overig</button></div></form>`;
}

function vatTab(line) {
  const refund = line.amount > 0;
  return `<form class="form" data-form="txvat" novalidate>
    <p class="full hint">${refund ? 'Dit is een teruggave van btw door de Belastingdienst.' : 'Dit is een betaling van btw aan de Belastingdienst.'} Lumika legt ${formatMoney(Math.abs(line.amount))} vast als btw-${refund ? 'teruggave' : 'betaling'}. Het telt niet mee voor omzet of kosten, maar wel voor de balans: het bedrag dat je nog moet betalen of terugkrijgt wordt daarmee lager.</p>
    <p class="err" role="alert" hidden></p><div class="actions"><button class="btn" type="submit">Leg vast als btw-${refund ? 'teruggave' : 'betaling'}</button></div></form>`;
}

function privateTab(line, modal) {
  const out = line.amount < 0;
  return `<form class="form" data-form="txprivate" novalidate>
    <p class="full hint">${out ? 'Dit is geld dat je privé hebt opgenomen of betaald vanaf je zakelijke rekening.' : 'Dit is geld dat je privé in je bedrijf hebt gestort.'} Lumika boekt het als privé-${out ? 'opname' : 'storting'} van ${formatMoney(Math.abs(line.amount))}. Het telt niet mee voor omzet of kosten.</p>
    <label class="f full"><span>Notitie (optioneel)</span><input name="note" data-draft maxlength="120" value="${esc(modal.draft.note ?? (line.status === 'private' ? line.note : ''))}" autocomplete="off"></label>
    <p class="err" role="alert" hidden></p><div class="actions"><button class="btn" type="submit">Zet op privé</button></div></form>`;
}

/** The "Transactie koppelen" window. Empty when none is open. */
function modal(ctx) {
  const m = ctx.state.tx.modal;
  if (!m) return '';
  const line = findLine(ctx.data, m.id);
  if (!line) return '';
  const tabs = line.amount < 0 ? [['costs', 'Kosten'], ['vat', 'Btw'], ['other', 'Overig']] : [['sales', 'Verkoop'], ['vat', 'Btw'], ['other', 'Overig']];
  const tab = tabs.some(([id]) => id === m.tab) ? m.tab : tabs[0][0];
  let content;
  if (m.kind === 'private') content = privateTab(line, m);
  else {
    const tabBar = `<div class="seg" role="tablist" aria-label="Koppelen aan">${tabs.map(([id, label]) => `<button type="button" role="tab" data-act="tx-tab" data-t="${id}" aria-pressed="${tab === id}">${label}</button>`).join('')}</div>`;
    const inner = tab === 'costs' ? expenseTab(ctx, line, m) : tab === 'sales' ? salesTab(ctx, line, m) : tab === 'vat' ? vatTab(line) : otherTab(line, m);
    content = `${tabBar}${inner}`;
  }
  const kinds = `<div class="seg" role="group" aria-label="Soort"><button type="button" data-act="tx-kind" data-k="business" aria-pressed="${m.kind !== 'private'}">Zakelijk</button><button type="button" data-act="tx-kind" data-k="private" aria-pressed="${m.kind === 'private'}">Privé</button></div>`;
  return `<div class="modal-back" data-act="tx-close"></div>
    <div class="modal" role="dialog" aria-modal="true" aria-label="Transactie koppelen">
      <div class="modal-head"><h2>Transactie koppelen</h2><button class="btn ghost small" type="button" data-act="tx-close">Sluiten</button></div>
      <div class="txsummary"><span class="txdate">${formatDate(line.date)}</span><div class="txmain"><b>${esc(line.name || line.desc || 'Banktransactie')}</b>${line.name && line.desc ? `<span class="sub">${esc(line.desc)}</span>` : ''}</div>${money(line.amount)}</div>
      ${currentStatus(ctx, line)}${m.error ? `<p class="err" role="alert" style="grid-column:auto">${esc(m.error)}</p>` : ''}
      <div class="modal-body">${kinds}${content}</div></div>`;
}
