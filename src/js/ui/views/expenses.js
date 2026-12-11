import { BASE_CATEGORIES } from '../../constants.js';
import { formatDate } from '../../core/dates.js';
import { esc } from '../../core/escape.js';
import { formatMoney, sumOf } from '../../core/money.js';
import { receiptsOf } from '../../domain/receipts.js';
import { expenseAmounts } from '../../domain/vat.js';
import { categoriesFor, enabledModules } from '../../modules/registry.js';
import { acts, checkField, dateField, emptyRow, findEdit, formActions, head, moneyField, opt, selectField, textField, vatOptions } from '../components/html.js';
import { extraHtml } from '../components/extras.js';
import { addPhotoLink } from './receipts.js';

const EXP_FILTERS = [['all', 'Alle'], ['nobon', 'Zonder bon']];

/** The bon column: the manual flag, or the linked photos, plus a link to add a photo. */
function receiptCell(e, photos) {
  const status = photos
    ? `<button class="tag ok" type="button" data-act="show-rcpt" data-id="${esc(e.id)}" title="Bonnen bekijken">${photos === 1 ? 'Foto' : `${photos} foto's`}</button>`
    : `<button class="tag${e.receipt ? ' ok' : ''}" type="button" data-act="receipt" data-id="${esc(e.id)}" title="Klik om te wijzigen">${e.receipt ? 'Bewaard' : 'Ontbreekt'}</button>`;
  return `${status}${addPhotoLink(e.id)}`;
}

export function viewExpenses(ctx) {
  const { kor, calc, data } = ctx;
  const edit = findEdit(ctx, data.entries, 'exp');
  const v = edit ?? { date: ctx.today, party: '', desc: '', amount: undefined, vatRate: 21, cat: 'Overig', bizPct: 100, receipt: true, x: {} };
  const categories = categoriesFor(data, BASE_CATEGORIES);
  if (!categories.includes(v.cat)) categories.push(v.cat);

  const form = `<form class="form" data-form="exp" data-preview="exp" novalidate>
    ${dateField('Datum', 'date', v.date)}
    ${textField('Leverancier', 'party', v.party, { list: 'dl-party', placeholder: 'Bijv. Shopify' })}
    ${textField('Omschrijving', 'desc', v.desc, { span2: true })}
    ${moneyField('Bedrag incl. btw (€)', 'amount', v.amount)}
    ${kor ? '' : selectField('Btw in dit bedrag', 'vatRate', vatOptions(v.vatRate))}
    ${selectField('Soort', 'cat', opt(categories.map((c) => [c, c]), v.cat))}
    <label class="f"><span>Zakelijk (%)</span><input type="number" name="bizPct" min="1" max="100" step="1" value="${v.bizPct}" inputmode="numeric"></label>
    ${extraHtml(ctx, 'exp', v.x, 'x_')}
    ${checkField('Bon of factuur bewaard', 'receipt', v.receipt)}
    ${checkField('Nog niet betaald (komt als crediteur op de balans)', 'unpaid', v.status === 'open')}
    ${checkField('Buitenlandse leverancier (btw mogelijk verlegd)', 'foreign', v.foreign === true)}
    <p class="preview"></p><p class="hint full" data-asset></p>${formActions(ctx, 'Toevoegen')}</form>`;

  const missing = calc.exp.filter((e) => !e.receipt).length;
  const shown = ctx.state.expFilter === 'nobon' ? calc.exp.filter((e) => !e.receipt) : calc.exp;
  const amounts = shown.map((e) => expenseAmounts(e, kor));
  const totalCost = sumOf(calc.exp, (e) => expenseAmounts(e, kor).cost); // the headline always covers the whole year, not the filter
  const rows = shown.length
    ? shown
        .map((e, i) => {
          const a = amounts[i];
          const notes = enabledModules(data).flatMap((m) => m.saleNotes?.(e, ctx) ?? []);
          return `<tr><td class="d">${formatDate(e.date)}</td><td>${esc(e.party)}${e.desc ? `<span class="sub">${esc(e.desc)}</span>` : ''}${notes.length ? `<span class="sub">${esc(notes.join(' · '))}</span>` : ''}${e.recurringId ? '<span class="sub">Terugkerend</span>' : ''}${e.status === 'open' ? `<button class="tag" type="button" data-act="exp-paid" data-id="${esc(e.id)}" title="Markeer als betaald">Nog te betalen</button>` : ''}${e.foreign ? '<span class="sub">Buitenlandse leverancier</span>' : ''}</td><td class="d">${esc(e.cat)}</td><td class="n">${formatMoney(a.gross)}</td>${kor ? '' : `<td class="n">${formatMoney(a.vatTotal)}</td>`}<td class="n">${formatMoney(a.cost)}${a.pct < 100 ? `<span class="sub">${a.pct}% zakelijk</span>` : ''}</td><td>${receiptCell(e, receiptsOf(data, e.id).length)}</td><td class="act">${acts(ctx, e.id, '', receiptsOf(data, e.id).length)}</td></tr>`;
        })
        .join('')
    : emptyRow(kor ? 7 : 8, calc.exp.length ? 'Alle uitgaven hebben een bon of foto.' : `Nog geen uitgaven in ${ctx.year}. Voeg hierboven je eerste kostenpost toe.`);
  const footer = shown.length
    ? `<tr><td colspan="3">Totaal${shown.length === calc.exp.length ? '' : ' (gefilterd)'}</td><td class="n">${formatMoney(sumOf(amounts, (a) => a.gross))}</td>${kor ? '' : `<td class="n">${formatMoney(sumOf(amounts, (a) => a.vatTotal))}</td>`}<td class="n">${formatMoney(sumOf(amounts, (a) => a.cost))}</td><td colspan="2"></td></tr>`
    : '';

  const foreign = calc.exp.filter((e) => e.foreign);
  const foreignNote = foreign.length
    ? `<p class="hint warn">${foreign.length} ${foreign.length === 1 ? 'uitgave staat' : 'uitgaven staan'} op een buitenlandse leverancier (samen ${formatMoney(sumOf(foreign, (e) => expenseAmounts(e, kor).gross))}). Bij diensten uit het buitenland kan de btw verlegd zijn. Lumika rekent dat niet uit; laat het controleren.</p>`
    : '';
  return `${head(ctx, 'Uitgaven', true)}<p class="lead">${kor ? 'Zonder btw-aftrek is het volledige bedrag inclusief btw je kostenpost.' : 'Je voert het bedrag inclusief btw in. Lumika haalt de btw eruit en telt die mee als voorbelasting.'}</p>${form}${foreignNote}
    <div class="sumline"><span>Kosten voor je winst <b>${formatMoney(totalCost)}</b></span><span>${missing ? `<b>${missing}</b> zonder bon of factuur` : 'Alle bonnen bewaard'}</span></div>
    <div class="seg" role="group" aria-label="Filter">${EXP_FILTERS.map(([key, label]) => `<button type="button" data-act="xfilter" data-f="${key}" aria-pressed="${ctx.state.expFilter === key}">${label}${key === 'nobon' ? ` (${missing})` : ''}</button>`).join('')}</div>
    <div class="tablewrap"><table><thead><tr><th>Datum</th><th>Leverancier</th><th>Soort</th><th class="n">Bedrag</th>${kor ? '' : '<th class="n">Btw</th>'}<th class="n">Kosten</th><th>Bon</th><th></th></tr></thead><tbody>${rows}</tbody><tfoot>${footer}</tfoot></table></div>`;
}
