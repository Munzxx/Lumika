import { formatDate, yearOf } from '../../core/dates.js';
import { esc } from '../../core/escape.js';
import { formatMoney, sumOf } from '../../core/money.js';
import { isInvoice } from '../../domain/invoice.js';
import { isOverdue } from '../../domain/ledger.js';
import { saleAmounts } from '../../domain/vat.js';
import { enabledModules, isModuleOn } from '../../modules/registry.js';
import { acts, checkField, dateField, emptyRow, findEdit, formActions, head, moneyField, selectField, textField, vatOptions } from '../components/html.js';
import { extraHtml } from '../components/extras.js';

const FILTERS = [['all', 'Alles'], ['open', 'Open'], ['paid', 'Betaald']];

export function viewSales(ctx) {
  const { kor, calc, data } = ctx;
  const edit = findEdit(ctx, data.entries, 'inc');
  const v = edit ?? { date: ctx.today, party: '', desc: '', amount: undefined, vatRate: 21, number: '', x: {}, status: isModuleOn(data, 'webshop') ? 'paid' : 'open' };
  const list = calc.inc.filter((e) => ctx.state.filter === 'all' || (ctx.state.filter === 'open' ? e.status !== 'paid' : e.status === 'paid'));

  const form = `<form class="form" data-form="inc" data-preview="inc" novalidate>
    ${dateField('Datum', 'date', v.date)}
    ${textField('Klant', 'party', v.party, { span2: true, list: 'dl-party', placeholder: 'Naam van je klant' })}
    ${textField('Omschrijving', 'desc', v.desc, { span2: true, placeholder: 'Wat heb je geleverd?' })}
    ${moneyField(`${kor ? 'Bedrag' : 'Bedrag excl. btw'} (€)`, 'amount', v.amount)}
    ${kor ? '' : selectField('Btw', 'vatRate', vatOptions(v.vatRate))}
    ${textField('Factuurnummer', 'number', v.number ?? '', { placeholder: data.company.autoNumber ? 'Automatisch' : '' })}
    ${extraHtml(ctx, 'inc', v.x, 'x_')}
    ${checkField('Al betaald', 'paid', v.status === 'paid')}
    <p class="preview"></p>${formActions(ctx, 'Toevoegen')}</form>`;

  const rows = list.length
    ? list
        .map((e) => {
          const a = saleAmounts(e, kor);
          const status =
            e.status === 'paid'
              ? '<span class="tag ok">Betaald</span>'
              : isOverdue(e, ctx.today)
                ? '<span class="tag bad">Te laat</span>'
                : `<span class="tag">Open${e.due ? ` tot ${formatDate(e.due)}` : ''}</span>`;
          const notes = enabledModules(data).flatMap((m) => m.saleNotes?.(e, ctx) ?? []);
          return `<tr><td class="d">${formatDate(e.date)}</td><td class="d">${esc(e.number)}</td><td>${esc(e.party)}${e.desc ? `<span class="sub">${esc(e.desc)}</span>` : ''}${notes.length ? `<span class="sub">${esc(notes.join(' · '))}</span>` : ''}</td><td class="n">${formatMoney(a.net)}</td>${kor ? '' : `<td class="n">${formatMoney(a.vat)}</td>`}<td class="n">${formatMoney(a.gross)}</td><td>${status}</td><td class="act">${acts(ctx, e.id, `${isInvoice(e) ? `<a class="link" href="#factuurweergave/${esc(e.id)}">Factuur</a>` : ''}<button class="link" type="button" data-act="paid" data-id="${esc(e.id)}">${e.status === 'paid' ? 'Zet open' : 'Betaald'}</button>`)}</td></tr>`;
        })
        .join('')
    : emptyRow(kor ? 7 : 8, data.entries.some((e) => e.type === 'inc' && yearOf(e.date) === ctx.year) ? 'Geen boekingen met dit filter.' : `Nog geen verkopen in ${ctx.year}. Voeg hierboven je eerste verkoop toe.`);

  const footer = list.length
    ? `<tr><td colspan="3">Totaal ${ctx.state.filter === 'all' ? '' : '(gefilterd)'}</td><td class="n">${formatMoney(sumOf(list, (e) => saleAmounts(e, kor).net))}</td>${kor ? '' : `<td class="n">${formatMoney(sumOf(list, (e) => saleAmounts(e, kor).vat))}</td>`}<td class="n">${formatMoney(sumOf(list, (e) => saleAmounts(e, kor).gross))}</td><td colspan="2"></td></tr>`
    : '';

  const filters = FILTERS.map(([key, label]) => `<button type="button" data-act="filter" data-f="${key}" aria-pressed="${ctx.state.filter === key}">${label}</button>`).join('');
  const importBtn = '<div class="btnrow"><a class="btn" href="#factuur">Nieuwe factuur</a><a class="btn ghost" href="#import">Orders importeren (Shopify CSV)</a></div>';
  return `${head(ctx, 'Verkopen', true)}<p class="lead">${kor ? 'Je past de KOR toe, dus er staat geen btw op je facturen.' : 'Boek hier je facturen en verkopen. Lumika rekent de btw voor je uit.'} Een factuur met regels en PDF maak je met <i>Nieuwe factuur</i>.</p>${importBtn}${form}
    <div><div class="seg" role="group" aria-label="Filter">${filters}</div></div>
    <div class="tablewrap"><table><thead><tr><th>Datum</th><th>Nr.</th><th>Klant</th><th class="n">Excl. btw</th>${kor ? '' : '<th class="n">Btw</th>'}<th class="n">Totaal</th><th>Status</th><th></th></tr></thead><tbody>${rows}</tbody><tfoot>${footer}</tfoot></table></div>`;
}
