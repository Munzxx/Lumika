import { formatDate, todayIso, yearOf } from '../../core/dates.js';
import { esc } from '../../core/escape.js';
import { formatMoney, sumOf } from '../../core/money.js';
import { isInvoice } from '../../domain/invoice.js';
import { saleStatus, STATUS_LABELS } from '../../domain/sales-list.js';
import { saleAmounts } from '../../domain/vat.js';
import { enabledModules, isModuleOn } from '../../modules/registry.js';
import { acts, checkField, dateField, emptyRow, findEdit, formActions, head, moneyField, selectField, textField, vatOptions } from '../components/html.js';
import { extraHtml } from '../components/extras.js';
import { mailWindow } from './invoice.js';

const FILTERS = [['all', 'Alles'], ['open', 'Niet betaald'], ['late', 'Verlopen'], ['paid', 'Betaald']];
const STATUS_CLASS = { open: 'tag', late: 'tag bad', paid: 'tag ok' };

/** The sales that the current filter shows. */
export function visibleSales(ctx) {
  const wanted = ctx.state.filter;
  return ctx.calc.inc.filter((e) => {
    if (wanted === 'all') return true;
    const status = saleStatus(e, ctx.today);
    return wanted === 'open' ? status !== 'paid' : status === wanted;
  });
}

/** Ids that are selected and still on the list. */
export const selectedIds = (ctx, list = visibleSales(ctx)) => {
  const shown = new Set(list.map((e) => e.id));
  return ctx.state.selected.filter((id) => shown.has(id));
};

/** The bar above the table: what can be done with the ticked sales. It is redrawn on its own when a box is ticked. */
export function selectionBar(ctx, list = visibleSales(ctx)) {
  const ids = selectedIds(ctx, list);
  if (ids.length === 0) return '<p class="muted sm">Vink verkopen aan om ze als betaald te markeren, te mailen, als PDF te downloaden, te exporteren of te verwijderen.</p>';
  const chosen = list.filter((e) => ids.includes(e.id));
  const invoices = chosen.filter(isInvoice);
  const count = ids.length === 1 ? '1 geselecteerd' : `${ids.length} geselecteerd`;
  if (ctx.state.selConfirm) {
    const sent = invoices.filter((e) => e.invoice.sentAt).length;
    const warn = sent ? ` ${sent === 1 ? 'Een factuur is' : `${sent} facturen zijn`} al naar een klant gemaild.` : '';
    return `<div class="selbar danger" role="alert"><span><b>${ids.length === 1 ? 'Deze verkoop' : `Deze ${ids.length} verkopen`} verwijderen?</b> Dit kun je niet terugdraaien. Ook de koppeling met de bank vervalt.${warn}</span><span class="btnrow"><button class="btn danger" type="button" data-act="sel-del-yes">Ja, verwijder</button><button class="btn ghost" type="button" data-act="sel-del-no">Nee</button></span></div>`;
  }
  const needInvoice = invoices.length === 0 ? ' disabled title="Alleen voor facturen die je met Lumika hebt gemaakt"' : '';
  const skipped = invoices.length < ids.length && invoices.length > 0 ? `<span class="muted sm">Mailen en PDF gelden voor ${invoices.length} van de ${ids.length}: de rest is geen factuur van Lumika.</span>` : '';
  return `<div class="selbar" role="status"><span><b>${count}</b> · ${formatMoney(sumOf(chosen, (e) => saleAmounts(e, ctx.kor).gross))}</span>
    <span class="btnrow"><button class="btn" type="button" data-act="sel-paid">Markeer als betaald</button><button class="btn ghost" type="button" data-act="sel-mail"${needInvoice}>Mailen (${invoices.length})</button><button class="btn ghost" type="button" data-act="sel-pdf"${needInvoice}>PDF downloaden (${invoices.length})</button><button class="btn ghost" type="button" data-act="sel-csv">Exporteren (CSV)</button><button class="btn ghost danger" type="button" data-act="sel-del">Verwijderen</button><button class="link" type="button" data-act="sel-clear">Selectie wissen</button></span>${skipped}</div>`;
}

export function viewSales(ctx) {
  const { kor, data } = ctx;
  const edit = findEdit(ctx, data.entries, 'inc');
  const v = edit ?? { date: ctx.today, party: '', desc: '', amount: undefined, vatRate: 21, number: '', x: {}, status: isModuleOn(data, 'webshop') ? 'paid' : 'open' };
  const list = visibleSales(ctx);
  const chosen = new Set(selectedIds(ctx, list));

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
          const state = saleStatus(e, ctx.today);
          const status = `<span class="${STATUS_CLASS[state]}">${STATUS_LABELS[state]}</span>${state === 'open' && e.due ? `<span class="sub">tot ${formatDate(e.due)}</span>` : ''}`;
          const notes = enabledModules(data).flatMap((m) => m.saleNotes?.(e, ctx) ?? []);
          const id = esc(e.id);
          const number = isInvoice(e) ? `<a class="link" href="#factuurweergave/${id}">${esc(e.number)}</a>` : esc(e.number);
          const sentAt = e.invoice?.sentAt ? `<span class="sub">Gemaild op ${formatDate(todayIso(new Date(e.invoice.sentAt)))}</span>` : '';
          return `<tr${chosen.has(e.id) ? ' class="picked"' : ''}><td class="pick"><input type="checkbox" data-act="sel-toggle" data-id="${id}" aria-label="Selecteer ${esc(e.number || e.party)}"${chosen.has(e.id) ? ' checked' : ''}></td><td class="d">${number}</td><td class="d hide-sm">${esc(e.invoice?.ref ?? '')}</td><td class="d hide-sm">${formatDate(e.date)}</td><td>${esc(e.party)}<span class="sub show-sm">${formatDate(e.date)}</span>${e.desc ? `<span class="sub">${esc(e.desc)}</span>` : ''}${notes.length ? `<span class="sub">${esc(notes.join(' · '))}</span>` : ''}${sentAt}</td><td class="n hide-sm">${formatMoney(a.net)}</td>${kor ? '' : `<td class="n hide-sm">${formatMoney(a.vat)}</td>`}<td class="n">${formatMoney(a.gross)}</td><td>${status}</td><td class="act">${acts(ctx, e.id, `<button class="link" type="button" data-act="paid" data-id="${id}">${e.status === 'paid' ? 'Zet open' : 'Betaald'}</button>`)}</td></tr>`;
        })
        .join('')
    : emptyRow(kor ? 9 : 10, data.entries.some((e) => e.type === 'inc' && yearOf(e.date) === ctx.year) ? 'Geen boekingen met dit filter.' : `Nog geen verkopen in ${ctx.year}. Maak je eerste factuur met Nieuwe factuur.`);

  const footer = list.length
    ? `<tr><td colspan="5">Totaal ${ctx.state.filter === 'all' ? '' : '(gefilterd)'}</td><td class="n hide-sm">${formatMoney(sumOf(list, (e) => saleAmounts(e, kor).net))}</td>${kor ? '' : `<td class="n hide-sm">${formatMoney(sumOf(list, (e) => saleAmounts(e, kor).vat))}</td>`}<td class="n">${formatMoney(sumOf(list, (e) => saleAmounts(e, kor).gross))}</td><td colspan="2"></td></tr>`
    : '';

  const filters = FILTERS.map(([key, label]) => `<button type="button" data-act="filter" data-f="${key}" aria-pressed="${ctx.state.filter === key}">${label}</button>`).join('');
  const toolbar = '<div class="btnrow"><a class="btn" href="#factuur">+ Factuur toevoegen</a><button class="btn ghost" type="button" data-act="goto-form" data-id="verkoop">Snel een verkoop boeken</button><a class="btn ghost" href="#import">Orders importeren (Shopify CSV)</a></div>';
  const mailing = ctx.state.mail ? data.entries.find((e) => e.id === ctx.state.mail.id && isInvoice(e)) : null;
  const allChosen = list.length > 0 && chosen.size === list.length;
  return `${head(ctx, 'Verkopen', true)}<p class="lead">${kor ? 'Je past de KOR toe, dus er staat geen btw op je facturen.' : 'Je facturen en verkopen van dit jaar. Lumika rekent de btw voor je uit.'}</p>${toolbar}
    <div><div class="seg" role="group" aria-label="Filter">${filters}</div></div>
    <div data-salesbar>${selectionBar(ctx, list)}</div>
    <div class="tablewrap"><table class="saleslist"><thead><tr><th class="pick"><input type="checkbox" data-act="sel-all" aria-label="Alles selecteren"${allChosen ? ' checked' : ''}></th><th>Nr.</th><th class="hide-sm">Kenmerk</th><th class="hide-sm">Datum</th><th>Klant</th><th class="n hide-sm">Excl. btw</th>${kor ? '' : '<th class="n hide-sm">Btw</th>'}<th class="n">Totaal</th><th>Status</th><th></th></tr></thead><tbody>${rows}</tbody><tfoot>${footer}</tfoot></table></div>
    <h2 class="sub-h">Snel een verkoop boeken</h2><p class="muted sm">Voor een verkoop zonder factuur, bijvoorbeeld een bestelling uit je webshop.</p>${form}${mailing ? mailWindow(ctx, mailing) : ''}`;
}
