// The invoice screens: the form to make or change an invoice (#factuur, or #factuur/ID) and the invoice itself with its
// buttons for PDF and printing (#factuurweergave/ID). The drawing of the page follows the same invoiceModel as the PDF.

import { formatDate } from '../../core/dates.js';
import { esc } from '../../core/escape.js';
import { formatMoney } from '../../core/money.js';
import { formatIban, formatQuantity, invoiceModel, isInvoice, missingCompanyDetails, paymentText } from '../../domain/invoice.js';
import { checkField, dateField, head, moneyValue, selectField, textField, vatOptions } from '../components/html.js';

/** One editable line of the invoice form. */
export function lineRow(ctx, line = null) {
  const unitLabel = ctx.kor ? 'Prijs per stuk (€)' : 'Prijs per stuk excl. btw (€)';
  return `<div class="invline" data-line>
    <label class="f invdesc"><span>Omschrijving</span><input name="line_desc" maxlength="300" value="${esc(line?.desc ?? '')}" placeholder="Wat heb je geleverd?" autocomplete="off"></label>
    <label class="f invqty"><span>Aantal</span><input name="line_qty" inputmode="decimal" value="${esc(line ? formatQuantity(line.qty100) : '1')}" autocomplete="off"></label>
    <label class="f invunit"><span>${unitLabel}</span><input name="line_unit" inputmode="decimal" placeholder="0,00" value="${esc(line ? moneyValue(line.unit) : '')}" autocomplete="off"></label>
    <button class="link danger invdel" type="button" data-act="inv-line-del">Regel weg</button></div>`;
}

export function viewInvoiceForm(ctx) {
  const { data, kor } = ctx;
  const found = data.entries.find((e) => e.id === ctx.state.param && isInvoice(e));
  const inv = found?.invoice;
  const v = found
    ? { date: found.date, delivery: inv.delivery || found.date, party: found.party, number: found.number, vatRate: found.vatRate, paid: found.status === 'paid', buyer: inv.buyer, note: inv.note ?? '', lines: inv.lines }
    : { date: ctx.today, delivery: ctx.today, party: '', number: '', vatRate: 21, paid: false, buyer: { address: '', city: '', email: '', btw: '' }, note: '', lines: [] };
  const missing = missingCompanyDetails(data.company);
  const warning = missing.length
    ? `<div class="banner warn" role="status"><span>Op een factuur horen je ${missing.join(', ')}. Vul ze aan bij <a href="#instellingen">Instellingen</a>, anders staan ze niet op de factuur.</span></div>`
    : '';
  const rows = (v.lines.length ? v.lines : [null]).map((line) => lineRow(ctx, line)).join('');
  const form = `<form class="form invform" data-form="invoice" data-preview="invoice" novalidate>
    ${textField('Klant', 'party', v.party, { span2: true, list: 'dl-party', placeholder: 'Naam van je klant' })}
    ${textField('Adres', 'buyerAddress', v.buyer.address, { placeholder: 'Straat en huisnummer' })}
    ${textField('Postcode en plaats', 'buyerCity', v.buyer.city)}
    ${textField('E-mailadres van de klant', 'buyerEmail', v.buyer.email)}
    ${textField('Btw-nummer van de klant (mag leeg)', 'buyerBtw', v.buyer.btw)}
    ${dateField('Factuurdatum', 'date', v.date)}
    ${dateField('Leverdatum', 'delivery', v.delivery)}
    ${textField('Factuurnummer', 'number', v.number, { placeholder: data.company.autoNumber ? 'Automatisch' : '' })}
    ${kor ? '' : selectField('Btw', 'vatRate', vatOptions(v.vatRate))}
    <div class="span2 invlines"><b class="invtitle">Regels</b><div data-lines>${rows}</div><div class="btnrow"><button class="btn ghost" type="button" data-act="inv-line-add">Regel toevoegen</button></div></div>
    ${textField('Opmerking op deze factuur (mag leeg)', 'note', v.note, { span2: true, placeholder: kor ? '' : 'Bijvoorbeeld de reden als je geen btw rekent' })}
    ${checkField('Al betaald', 'paid', v.paid)}
    ${checkField('Adres van de klant bewaren bij Contacten', 'remember', true)}
    <p class="preview"></p><p class="err" role="alert" hidden></p>
    <div class="actions"><button class="btn" type="submit">${found ? 'Opslaan' : 'Factuur maken'}</button><a class="btn ghost" href="${found ? `#factuurweergave/${esc(found.id)}` : '#verkoop'}">Annuleren</a></div></form>`;
  return `${head(ctx, found ? 'Factuur wijzigen' : 'Nieuwe factuur', false)}<p class="lead">${kor ? 'Je past de KOR toe: er komt geen btw op de factuur, wel de vermelding van de regeling.' : 'Lumika rekent de btw uit en zet de factuur als verkoop in je omzet en btw.'}</p>${warning}${form}`;
}

/** The invoice as it will be printed, built from the same model as the PDF. */
function sheet(model) {
  const sellerLines = [model.seller.street, model.seller.city, model.seller.kvk && `KvK ${model.seller.kvk}`, model.seller.btw && `Btw ${model.seller.btw}`, model.seller.email, model.seller.iban && `IBAN ${formatIban(model.seller.iban)}`].filter(Boolean);
  const buyerLines = [model.buyer.address, model.buyer.city, model.buyer.btw && `Btw ${model.buyer.btw}`].filter(Boolean);
  const meta = [['Factuurnummer', model.number], ['Factuurdatum', formatDate(model.date)], ['Leverdatum', formatDate(model.delivery)], ['Vervaldatum', formatDate(model.due)]];
  const lines = model.lines
    .map((l) => `<tr><td>${esc(l.desc)}</td><td class="n">${esc(l.quantity)}</td><td class="n">${formatMoney(l.unit)}</td><td class="n">${formatMoney(l.amount)}</td></tr>`)
    .join('');
  const totals = model.kor
    ? `<tr class="strong"><td colspan="3">Totaal</td><td class="n">${formatMoney(model.totals.gross)}</td></tr>`
    : `<tr><td colspan="3">Totaal excl. btw</td><td class="n">${formatMoney(model.totals.net)}</td></tr><tr><td colspan="3">Btw ${model.totals.rate}%</td><td class="n">${formatMoney(model.totals.vat)}</td></tr><tr class="strong"><td colspan="3">Totaal incl. btw</td><td class="n">${formatMoney(model.totals.gross)}</td></tr>`;
  const notes = [paymentText(model, formatDate), ...model.notes].map((t) => `<p>${esc(t)}</p>`).join('');
  return `<article class="invsheet" aria-label="Factuur ${esc(model.number)}">
    <header class="invhead"><div><h2>${esc(model.seller.name || 'Factuur')}</h2>${sellerLines.map((t) => `<div class="muted">${esc(t)}</div>`).join('')}</div>
    <div class="invmeta"><div class="invtitle2">Factuur</div>${meta.map(([k, val]) => `<div><span class="muted">${k}</span> <b>${esc(val)}</b></div>`).join('')}</div></header>
    <section class="invto"><small class="muted">Factuur aan</small><b>${esc(model.buyer.name)}</b>${buyerLines.map((t) => `<div>${esc(t)}</div>`).join('')}</section>
    <table class="invtable"><thead><tr><th>Omschrijving</th><th class="n">Aantal</th><th class="n">Prijs</th><th class="n">Bedrag</th></tr></thead><tbody>${lines}</tbody><tfoot>${totals}</tfoot></table>
    <section class="invnotes">${notes}</section></article>`;
}

export function viewInvoice(ctx) {
  const entry = ctx.data.entries.find((e) => e.id === ctx.state.param && isInvoice(e));
  if (!entry) {
    return `${head(ctx, 'Factuur', false)}<p class="lead">Deze factuur bestaat niet (meer).</p><div class="btnrow"><a class="btn" href="#verkoop">Naar verkopen</a></div>`;
  }
  const model = invoiceModel(ctx.data, entry);
  const id = esc(entry.id);
  const canShare = typeof navigator !== 'undefined' && typeof navigator.canShare === 'function';
  const bar = `<div class="btnrow noprint">
    <button class="btn" type="button" data-act="inv-pdf" data-id="${id}">PDF opslaan</button>
    ${canShare ? `<button class="btn ghost" type="button" data-act="inv-share" data-id="${id}">Delen</button>` : ''}
    <button class="btn ghost" type="button" data-act="inv-print">Afdrukken</button>
    <a class="btn ghost" href="#factuur/${id}">Wijzig</a>
    <button class="btn ghost" type="button" data-act="paid" data-id="${id}">${entry.status === 'paid' ? 'Zet open' : 'Markeer als betaald'}</button>
    <a class="btn ghost" href="#verkoop">Naar verkopen</a></div>`;
  const missing = missingCompanyDetails(ctx.data.company);
  const warning = missing.length ? `<div class="banner warn noprint" role="status"><span>Op deze factuur ontbreken je ${missing.join(', ')}. Vul ze aan bij <a href="#instellingen">Instellingen</a>.</span></div>` : '';
  return `${head(ctx, `Factuur ${esc(entry.number)}`, false)}${warning}${bar}${sheet(model)}`;
}
