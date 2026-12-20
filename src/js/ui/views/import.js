import { formatDate } from '../../core/dates.js';
import { esc } from '../../core/escape.js';
import { formatMoney } from '../../core/money.js';
import { MAPPING_FIELDS } from '../../domain/import/bank.js';
import { SOURCE_LABELS } from '../../domain/import/ingest.js';
import { effective, SECTIONS } from '../../domain/import/plan.js';
import { receiptDay } from '../../domain/receipts.js';
import { head, opt, selectField, textField } from '../components/html.js';
import { bankLinkView } from './bank-link.js';
import { moneybirdView } from './moneybird.js';
import { currentPlan, importCategories, importer, isSelected } from '../importer.js';

const ACTION_LABELS = {
  open: 'Bewaren, later koppelen',
  matched: 'Afgestemd, geen boeking nodig',
  expense: 'Boeken als uitgave',
  private: 'Privé (storting of opname)',
  neutral: 'Overig, met reden',
  drop: 'Niet bewaren',
};
const RULE_ACTIONS = [['expense', 'Boeken als uitgave'], ['neutral', 'Overig'], ['private', 'Privé']];
const GUIDE = `<details class="panel guide"><summary><b>Welke bestanden heb ik nodig?</b></summary>
  <ul class="hint">
    <li><b>Shopify-bestellingen</b>: Orders &rarr; Export &rarr; CSV voor Excel of andere programma's. Hieruit komt je omzet.</li>
    <li><b>Mollie-afrekening</b>: Rapporten &rarr; Afrekeningen &rarr; download als CSV. Hieruit komen de Mollie-kosten.</li>
    <li><b>Shopify-uitbetalingen</b>: Finance &rarr; Payouts &rarr; Export. Hieruit komen Shopify Payments-kosten en Collective-inkoop.</li>
    <li><b>PayPal-transacties</b>: Activiteit &rarr; Alle transacties &rarr; download-icoon &rarr; CSV. Hieruit komen de PayPal-kosten, en Lumika controleert of je opnames op je bankrekening staan. Aankopen en privébetalingen in dit bestand worden genegeerd en niet bewaard.</li>
    <li><b>Bankbestand</b>: CSV met komma's (bunq) of puntkomma's (ING). Je kiest zelf of het je zakelijke of je privérekening is.</li>
    <li><b>Google Ads</b>: Facturering &rarr; Transacties &rarr; rapport downloaden (in het Engels). Alleen volledige, afgelopen maanden worden geboekt.</li>
  </ul>
  <p class="hint">Je omzet komt alleen uit Shopify-bestellingen. Mollie, PayPal, Shopify Payments, Google en je bank worden daaraan gekoppeld of leveren kosten en privé-boekingen op, nooit omzet. Bestanden blijven in je browser en worden pas bewaard als je boekt.</p></details>`;
const DROPSHIPPING = `<p class="hint"><b>Dropshipping?</b> Upload bestellingen en uitbetalingen samen. Je bestellingen zijn je omzet, ook als een groot deel van het bedrag naar de leverancier gaat. Uitbetalingen (Shopify, Mollie, PayPal) leveren de kosten en de controle of het geld is binnengekomen, nooit omzet. Of je het hele orderbedrag als omzet telt of alleen je marge, hangt af van hoe de Belastingdienst jouw verkoop ziet. Bespreek dat met je boekhouder.</p>`;

function fileList(imp) {
  const rows = imp.results.map((r) => {
    if (!r.ok) return `<li><span class="tag bad">Niet gelezen</span> <b>${esc(r.name)}</b><span class="sub">${esc(r.message)}</span></li>`;
    const issues = r.issues.length ? `<span class="sub hint warn">${r.issues.map(esc).join('<br>')}</span>` : '';
    return `<li><span class="tag ok">${esc(SOURCE_LABELS[r.kind] ?? r.kind)}</span> <b>${esc(r.name)}</b><span class="sub">${esc(r.summary)}</span>${issues}</li>`;
  });
  imp.sources.bankFiles.forEach((file, i) => {
    rows.push(`<li><label class="f"><span>${esc(file.name)} is mijn</span><select data-imp="role" data-id="${i}">${opt([['business', 'zakelijke rekening'], ['private', 'privérekening']], file.role)}</select></label>${file.role === 'private' ? '<span class="sub hint">Regels van een privérekening worden alleen gebruikt om te zien wie iets betaalde. Ze worden niet bewaard.</span>' : ''}</li>`);
  });
  return rows.length ? `<ul class="implist">${rows.join('')}</ul>` : '';
}

function mappingForm(imp) {
  const pending = imp.mappings[0];
  if (!pending) return '';
  const columns = pending.header.map((name, i) => [i, name || `Kolom ${i + 1}`]);
  const selects = MAPPING_FIELDS.map(([field, label]) => selectField(esc(label), `col_${field}`, opt([['', '(geen)'], ...columns], pending.mapping[field] ?? -1))).join('');
  return `<form class="form" data-form="impmap" novalidate><p class="full"><b>${esc(pending.name)}</b>: dit bankbestand is niet automatisch herkend. Kies welke kolom waar voor dient.</p>${selects}
    <p class="err" role="alert" hidden></p><div class="actions"><button class="btn" type="submit">Lees dit bestand</button><button class="btn ghost" type="button" data-act="imp-map-cancel">Overslaan</button></div></form>`;
}

function receiptLabel(r) {
  return [formatDate(receiptDay(r)), r.amount ? formatMoney(r.amount) : 'bedrag onbekend', r.party || r.name].filter(Boolean).join(' · ');
}

function itemControls(item, decision, categories, receipts) {
  const out = [];
  if (item.needsSource) {
    out.push(`<label class="f"><span>Betaald vanaf</span><select data-imp="source" data-id="${esc(item.id)}">${opt([['', 'Kies...'], ['business', 'Zakelijke rekening'], ['private', 'Privé (storting in natura)']], decision.source ?? '')}</select></label>`);
  }
  if (item.kind === 'bank') {
    out.push(`<label class="f"><span>Wat is dit?</span><select data-imp="action" data-id="${esc(item.id)}">${opt(item.actions.map((a) => [a, ACTION_LABELS[a]]), decision.action)}</select></label>`);
    if (decision.action === 'expense') {
      const list = categories.includes(decision.cat) ? categories : [...categories, decision.cat];
      out.push(`<label class="f"><span>Soort</span><select data-imp="cat" data-id="${esc(item.id)}">${opt(list.map((c) => [c, c]), decision.cat)}</select></label>`);
      if (item.receiptIds.length) {
        const options = [['', 'Geen bon'], ...item.receiptIds.map((id) => [id, receiptLabel(receipts.find((r) => r.id === id))])];
        out.push(`<label class="f span2"><span>Bon koppelen</span><select data-imp="receipt" data-id="${esc(item.id)}">${opt(options, decision.receipt ?? '')}</select></label>`);
        const chosen = receipts.find((r) => r.id === decision.receipt);
        if (chosen?.amount && chosen.amount !== -item.amount) {
          out.push(`<span class="sub hint warn span2">Het bedrag op de bon (${formatMoney(chosen.amount)}) wijkt af van de afschrijving (${formatMoney(-item.amount)}). Er wordt het bedrag van de bank geboekt.</span>`);
        }
        if (item.receiptHint && !decision.receipt) out.push(`<span class="sub hint warn span2">${esc(item.receiptHint)}</span>`);
      }
      out.push(`<label class="f"><span>Leverancier</span><input data-imp="party" data-id="${esc(item.id)}" maxlength="120" value="${esc(decision.party || item.line.name || '')}" placeholder="${esc(item.line.name || 'Onbekend')}" autocomplete="off"></label>`);
    }
  }
  return out.length ? `<div class="impctl">${out.join('')}</div>` : '';
}

function itemRow(item, decisions, categories, receipts) {
  const decision = effective(item, decisions);
  const selected = isSelected(item, decisions);
  const check = item.kind === 'bank' ? '' : `<input type="checkbox" data-imp="include" data-id="${esc(item.id)}" aria-label="Boek ${esc(item.title)}"${decision.include ? ' checked' : ''}>`;
  const warnings = item.warnings.map((w) => `<span class="sub hint warn">${esc(w)}</span>`).join('');
  const note = item.kind === 'bank' && decision.note ? `<span class="sub">${esc(decision.note)}</span>` : '';
  return `<li class="impitem${selected ? ' on' : ''}"><div class="imphead">${check}<div class="imptitle"><b>${esc(item.title)}</b><span class="sub">${formatDate(item.date)}${item.detail ? ` · ${esc(item.detail)}` : ''}</span>${note}${warnings}</div><span class="mono impamt${item.amount < 0 ? ' neg' : ''}">${formatMoney(item.amount)}</span></div>${itemControls(item, decision, categories, receipts)}</li>`;
}

function checkList(plan) {
  if (!plan.checks.length) return '';
  const rows = plan.checks
    .map((c) => {
      const tag = c.level === 'warn' ? '<span class="tag">Controleer</span>' : c.level === 'ok' ? '<span class="tag ok">Klopt</span>' : '<span class="tag">Info</span>';
      return `<li>${tag} <b>${esc(c.title)}</b><span class="sub">${esc(c.detail)}</span>${c.warnings.map((w) => `<span class="sub hint warn">${esc(w)}</span>`).join('')}</li>`;
    })
    .join('');
  return `<section class="sec"><h3>Controles</h3><ul class="implist">${rows}</ul></section>`;
}

function planView(imp, plan, receipts) {
  const categories = importCategories();
  const sections = SECTIONS.map(([id, title, text]) => {
    const items = plan.items.filter((item) => item.section === id);
    if (!items.length) return '';
    const bulk = items.some((i) => i.needsSource)
      ? '<span class="btnrow"><button class="btn ghost" type="button" data-act="imp-all-private">Alles privé betaald</button><button class="btn ghost" type="button" data-act="imp-all-business">Alles zakelijk betaald</button></span>'
      : '';
    return `<section class="sec"><div class="panel-head"><h3>${title}</h3>${bulk}</div><p class="hint">${text}</p><ul class="implist">${items.map((i) => itemRow(i, imp.decisions, categories, receipts)).join('')}</ul></section>`;
  }).join('');
  const selected = plan.items.filter((item) => isSelected(item, imp.decisions)).length;
  const notes = [];
  if (plan.knownCount) notes.push(`${plan.knownCount} ${plan.knownCount === 1 ? 'regel staat' : 'regels staan'} al in Lumika en ${plan.knownCount === 1 ? 'wordt' : 'worden'} niet nog eens geboekt.`);
  if (plan.privateIgnored) notes.push(`${plan.privateIgnored} ${plan.privateIgnored === 1 ? 'regel' : 'regels'} van je privérekening ${plan.privateIgnored === 1 ? 'is' : 'zijn'} alleen gebruikt om te koppelen en niet bewaard.`);
  if (plan.ignored.length) notes.push(`Niet verwerkt: ${plan.ignored.map((i) => `${i.title} (${i.reason})`).join(', ')}.`);
  const empty = !plan.items.length ? '<p class="hint">Er is niets nieuws om te boeken in deze bestanden.</p>' : '';
  const error = imp.error ? `<p class="err" role="alert" style="grid-column:auto">${esc(imp.error)}</p>` : '';
  return `${checkList(plan)}${sections}${empty}${notes.length ? `<p class="hint">${notes.map(esc).join(' ')}</p>` : ''}${error}
    <div class="btnrow"><button class="btn" type="button" data-act="imp-apply"${selected ? '' : ' disabled'}>Boek ${selected} ${selected === 1 ? 'regel' : 'regels'}</button></div>`;
}

function rulesView(ctx) {
  const categories = importCategories();
  const form = `<form class="form" data-form="imprule" novalidate>
    ${textField('Een bankregel met de tekst', 'match', '', { placeholder: 'Bijv. adobe' })}
    ${selectField('moet altijd', 'action', opt(RULE_ACTIONS, 'expense'))}
    ${selectField('Soort (bij uitgave)', 'cat', opt(categories.map((c) => [c, c]), 'Overig'))}
    ${textField('Leverancier (bij uitgave)', 'party', '')}
    <p class="err" role="alert" hidden></p><div class="actions"><button class="btn" type="submit">Regel toevoegen</button></div></form>`;
  const rows = ctx.data.importRules.length
    ? ctx.data.importRules
        .map((r) => `<li><b>"${esc(r.match)}"</b> &rarr; ${esc(RULE_ACTIONS.find(([a]) => a === r.action)?.[1] ?? r.action)}${r.action === 'expense' ? ` · ${esc(r.cat)}${r.party ? ` · ${esc(r.party)}` : ''}` : ''}${deleteButton(ctx, r.id)}</li>`)
        .join('')
    : '';
  return `<section class="sec"><h3>Herkenningsregels</h3><p class="hint">Terugkerende bankregels, zoals een abonnement, kun je hier één keer uitleggen. Een regel geldt bij de volgende import; alleen uitgaven kunnen als kosten worden geboekt.</p>${rows ? `<ul class="implist">${rows}</ul>` : ''}${form}</section>`;
}

function deleteButton(ctx, id) {
  if (ctx.state.confirm === id) {
    return ` <span class="muted sm">Zeker?</span> <button class="link danger" type="button" data-act="del-yes" data-id="${esc(id)}">Ja, verwijder</button> <button class="link" type="button" data-act="del-no">Nee</button>`;
  }
  return ` <button class="link danger" type="button" data-act="del" data-id="${esc(id)}">Verwijder</button>`;
}

export function viewImport(ctx) {
  const imp = importer();
  const plan = currentPlan();
  const picker = `<div class="btnrow"><label class="btn" style="display:inline-flex;align-items:center;cursor:pointer">Kies bestanden<input type="file" accept=".csv,.txt,text/csv,text/plain" multiple data-file="import" hidden></label>${imp.sources.files.length || imp.results.length ? '<button class="btn ghost" type="button" data-act="imp-clear">Alles wissen</button>' : ''}</div>`;
  return `${head(ctx, 'Importeren', false)}<p class="lead">Lees exports van Shopify, Mollie, PayPal, Google Ads en je bank in. Lumika maakt eerst een controlelijst; er wordt niets geboekt voordat jij dat bevestigt. Je bankregels komen daarna op de pagina <a class="link" href="#bank">Bank</a>, waar je ze aan uitgaven en verkopen koppelt.</p>${DROPSHIPPING}${GUIDE}${picker}${bankLinkView(ctx)}${moneybirdView()}${fileList(imp)}${mappingForm(imp)}${plan ? planView(imp, plan, ctx.data.receipts) : ''}${rulesView(ctx)}`;
}
