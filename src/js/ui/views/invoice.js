// The invoice screens: the form to make or change an invoice (#factuur, or #factuur/ID) and the invoice itself with its
// buttons for PDF and printing (#factuurweergave/ID). The drawing of the page follows the same invoiceModel as the PDF.

import { formatDate, formatDateLong, todayIso } from '../../core/dates.js';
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
    <label class="f invdate"><span>Datum (mag leeg)</span><input type="date" name="line_date" value="${esc(line?.date ?? '')}"></label>
    <button class="link danger invdel" type="button" data-act="inv-line-del">Regel weg</button></div>`;
}

export function viewInvoiceForm(ctx) {
  const { data, kor } = ctx;
  const found = data.entries.find((e) => e.id === ctx.state.param && isInvoice(e));
  const inv = found?.invoice;
  const v = found
    ? { date: found.date, delivery: inv.delivery || found.date, party: found.party, number: found.number, vatRate: found.vatRate, paid: found.status === 'paid', buyer: inv.buyer, note: inv.note ?? '', ref: inv.ref ?? '', lines: inv.lines }
    : { date: ctx.today, delivery: ctx.today, party: '', number: '', vatRate: 21, paid: false, buyer: { address: '', city: '', email: '', btw: '' }, note: '', ref: '', lines: [] };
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
    ${textField('Kenmerk (mag leeg)', 'ref', v.ref, { placeholder: 'Bijvoorbeeld een ordernummer' })}
    ${kor ? '' : selectField('Btw', 'vatRate', vatOptions(v.vatRate))}
    <div class="span2 invlines"><b class="invtitle">Regels</b><div data-lines>${rows}</div><div class="btnrow"><button class="btn ghost" type="button" data-act="inv-line-add">Regel toevoegen</button></div></div>
    ${textField('Opmerking op deze factuur (mag leeg)', 'note', v.note, { span2: true, placeholder: kor ? '' : 'Bijvoorbeeld de reden als je geen btw rekent' })}
    ${checkField('Al betaald', 'paid', v.paid)}
    ${checkField('Adres van de klant bewaren bij Contacten', 'remember', true)}
    <p class="preview"></p><p class="err" role="alert" hidden></p>
    <div class="actions"><button class="btn" type="submit">${found ? 'Opslaan' : 'Factuur maken'}</button><a class="btn ghost" href="${found ? `#factuurweergave/${esc(found.id)}` : '#verkoop'}">Annuleren</a></div></form>`;
  return `${head(ctx, found ? 'Factuur wijzigen' : 'Nieuwe factuur', false)}<p class="lead">${kor ? 'Je past de KOR toe: er komt geen btw op de factuur, wel de vermelding van de regeling.' : 'Lumika rekent de btw uit en zet de factuur als verkoop in je omzet en btw.'}</p>${warning}${form}`;
}

/** The invoice as it will be printed, built from the same model as the PDF and laid out the same way. */
function sheet(model) {
  const seller = model.seller;
  const groups = [
    [seller.street, seller.city],
    [seller.email, seller.phone],
    [seller.kvk && `KVK: ${seller.kvk}`, seller.btw && `Btw: ${seller.btw}`, seller.iban && `Bank: ${formatIban(seller.iban)}`],
  ].map((group) => group.filter(Boolean)).filter((group) => group.length > 0);
  const sellerHtml = `<b>${esc(seller.name)}</b>${groups.map((group) => `<div class="invgroup">${group.map((t) => `<div>${esc(t)}</div>`).join('')}</div>`).join('')}`;
  const buyerLines = [model.buyer.address, model.buyer.city, model.buyer.btw && `Btw ${model.buyer.btw}`].filter(Boolean);
  const meta = [['Factuurdatum:', formatDate(model.date)], ['Vervaldatum:', formatDate(model.due)]];
  if (model.delivery !== model.date) meta.splice(1, 0, ['Leverdatum:', formatDate(model.delivery)]);
  const vatHead = model.kor ? '' : '<th class="n">Btw</th>';
  const lines = model.lines
    .map((l) => `<tr><td class="q">${esc(l.quantity)} x</td><td>${esc(l.desc)}${l.date ? `<div class="invlinedate">Datum: ${esc(formatDateLong(l.date))}</div>` : ''}</td><td class="n">${formatMoney(l.unit)}</td><td class="n">${formatMoney(l.amount)}</td>${model.kor ? '' : `<td class="n">${l.vat}%</td>`}</tr>`)
    .join('');
  const totals = model.kor
    ? `<tr class="strong"><td colspan="3">Totaal</td><td class="n">${formatMoney(model.totals.gross)}</td></tr>`
    : `<tr><td colspan="3">Subtotaal</td><td class="n">${formatMoney(model.totals.net)}</td><td></td></tr><tr><td colspan="3">${model.totals.rate}% btw</td><td class="n">${formatMoney(model.totals.vat)}</td><td></td></tr><tr class="strong"><td colspan="3">Totaal</td><td class="n">${formatMoney(model.totals.gross)}</td><td></td></tr>`;
  const notes = [paymentText(model, formatDate), ...model.notes].map((t) => `<p>${esc(t)}</p>`).join('');
  return `<article class="invsheet" aria-label="Factuur ${esc(model.number)}">
    <header class="invtop"><div class="invlogo">${seller.logo ? `<img src="${esc(seller.logo)}" alt="">` : ''}</div><div class="invseller">${sellerHtml}</div></header>
    <section class="invto"><b>${esc(model.buyer.name)}</b>${buyerLines.map((t) => `<div>${esc(t)}</div>`).join('')}</section>
    <section class="invtitlebar"><div><h2 class="invtitle2">Factuur ${esc(model.number)}</h2>${model.ref ? `<div class="invref"><b>Kenmerk:</b> ${esc(model.ref)}</div>` : ''}</div>
    <div class="invmeta">${meta.map(([k, val]) => `<div><b>${k}</b><span>${esc(val)}</span></div>`).join('')}</div></section>
    <table class="invtable"><thead><tr><th></th><th>Omschrijving</th><th class="n">Bedrag</th><th class="n">Totaal</th>${vatHead}</tr></thead><tbody>${lines}</tbody><tfoot>${totals}</tfoot></table>
    <section class="invnotes">${notes}</section></article>`;
}

/** The window to mail the invoice. The text is the person's to change; nothing is sent before "Versturen". */
export function mailWindow(ctx, entry) {
  const m = ctx.state.mail;
  if (!m || m.id !== entry.id) return '';
  const sent = entry.invoice.sentAt ? `<p class="banner info" role="status"><span>Deze factuur is al verstuurd op ${esc(formatDate(todayIso(new Date(entry.invoice.sentAt))))}. Je kunt hem opnieuw versturen.</span></p>` : '';
  return `<div class="modal-back noprint" data-act="mail-close"></div>
    <div class="modal noprint" role="dialog" aria-modal="true" aria-label="Factuur mailen">
      <div class="modal-head"><h2>Factuur mailen${m.total > 1 ? ` (${m.position} van ${m.total})` : ''}</h2><button class="btn ghost small" type="button" data-act="mail-close"${m.busy ? ' disabled' : ''}>Sluiten</button></div>
      <div class="modal-body">${sent}
        <label class="f"><span>Aan</span><input type="email" data-mail="to" value="${esc(m.to)}" maxlength="254" autocomplete="off" placeholder="naam@bedrijf.nl"${m.busy ? ' disabled' : ''}></label>
        <label class="f"><span>Onderwerp</span><input data-mail="subject" value="${esc(m.subject)}" maxlength="200" autocomplete="off"${m.busy ? ' disabled' : ''}></label>
        <label class="f"><span>Bericht</span><textarea data-mail="body" rows="9" maxlength="5000"${m.busy ? ' disabled' : ''}>${esc(m.body)}</textarea></label>
        <p class="muted">De factuur gaat als PDF in de bijlage mee. De mail wordt verstuurd vanaf je eigen Gmail-adres en staat daarna ook in je map Verzonden. De eerste keer vraagt Google om toestemming om te mailen.</p>
        ${m.error ? `<p class="err" role="alert">${esc(m.error)}</p>` : ''}
        <div class="actions"><button class="btn" type="button" data-act="mail-send"${m.busy ? ' disabled' : ''}>${m.busy ? 'Bezig met versturen…' : 'Versturen'}</button>${m.queue.length ? `<button class="btn ghost" type="button" data-act="mail-skip"${m.busy ? ' disabled' : ''}>Deze overslaan</button>` : ''}<button class="btn ghost" type="button" data-act="mail-close"${m.busy ? ' disabled' : ''}>${m.total > 1 ? 'Stoppen' : 'Annuleren'}</button></div>
      </div></div>`;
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
    <button class="btn" type="button" data-act="inv-mail" data-id="${id}">Mailen</button>
    <button class="btn ghost" type="button" data-act="inv-pdf" data-id="${id}">PDF opslaan</button>
    ${canShare ? `<button class="btn ghost" type="button" data-act="inv-share" data-id="${id}">Delen</button>` : ''}
    <button class="btn ghost" type="button" data-act="inv-print">Afdrukken</button>
    <a class="btn ghost" href="#factuur/${id}">Wijzig</a>
    <button class="btn ghost" type="button" data-act="paid" data-id="${id}">${entry.status === 'paid' ? 'Zet open' : 'Markeer als betaald'}</button>
    <a class="btn ghost" href="#verkoop">Naar verkopen</a></div>`;
  const missing = missingCompanyDetails(ctx.data.company);
  const warning = missing.length ? `<div class="banner warn noprint" role="status"><span>Op deze factuur ontbreken je ${missing.join(', ')}. Vul ze aan bij <a href="#instellingen">Instellingen</a>.</span></div>` : '';
  const sentAt = entry.invoice.sentAt ? `<p class="muted noprint">Gemaild op ${esc(formatDate(todayIso(new Date(entry.invoice.sentAt))))}${model.buyer.email ? ` · ${esc(model.buyer.email)}` : ''}</p>` : '';
  return `${head(ctx, `Factuur ${esc(entry.number)}`, false)}${warning}${bar}${sentAt}${sheet(model)}${mailWindow(ctx, entry)}`;
}
