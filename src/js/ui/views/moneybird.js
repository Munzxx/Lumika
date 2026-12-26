// The Moneybird section of the import page: connect with a personal token, choose what to fetch, check the list, book.

import { esc } from '../../core/escape.js';
import { formatDate } from '../../core/dates.js';
import { formatMoney } from '../../core/money.js';
import { checkField, opt, selectField } from '../components/html.js';
import { defaultMoneybirdSince, moneybirdState, suggestedProxy } from '../moneybird.js';

const GUIDE = `<details class="panel guide"><summary><b>Zo laad je je Moneybird-gegevens</b></summary>
  <ol class="hint">
    <li>Maak in Moneybird een persoonlijk API-token (Gebruiker, Applicaties of Persoonlijke API-tokens; de namen kunnen verschillen). Vink verkoopfacturen, documenten, bank en instellingen aan. Een token geeft Moneybird-toegang tot je hele administratie, dus bewaar het nergens en verwijder het in Moneybird als je klaar bent.</li>
    <li>Plak het token hieronder. Het blijft in het geheugen van deze pagina, wordt alleen naar Moneybird gestuurd en is na het ophalen vergeten. Lumika leest alleen; er wordt niets in Moneybird gewijzigd.</li>
    <li>Weigert je browser de verbinding met Moneybird? Maak dan eenmalig je eigen doorgeefadres: een klein Google-script in je eigen Google-account (geen kosten, geen Cloudflare) of een Worker. Zie <code>worker/README.md</code>. Het geeft alleen leesaanroepen door en bewaart niets. Plak het adres in het tweede veld.</li>
    <li>Kies wat je wilt ophalen. Je krijgt eerst een lijst te zien. Wat Lumika niet netjes kan overnemen, bijvoorbeeld creditfacturen of facturen met meerdere btw-tarieven, wordt overgeslagen en met de reden getoond.</li>
    <li>Laad je later opnieuw, dan worden facturen en banktransacties die er al zijn niet nog eens geboekt.</li>
  </ol></details>`;

const status = (mb) => {
  const wait = mb.wait ? `<p class="hint" role="status">Moneybird laat maar een beperkt aantal aanvragen per vijf minuten toe. Lumika wacht ${esc(mb.wait)} seconden en gaat dan door.</p>` : '';
  const busy = mb.busy ? `<p class="hint" role="status">Bezig met Moneybird${mb.step ? `: ${esc(mb.step)}` : ''}…</p>` : '';
  return `${mb.error ? `<p class="err" role="alert">${esc(mb.error)}</p>` : ''}${mb.note ? `<p class="hint ok" role="status">${esc(mb.note)}</p>` : ''}${busy}${wait}`;
};

function connectForm(mb) {
  return `<form class="form" data-form="mbconnect" novalidate autocomplete="off">
    <label class="f span2"><span>Moneybird-token</span><input name="mbtoken" type="password" autocomplete="off" autocapitalize="off" spellcheck="false"></label>
    <label class="f span2"><span>Adres van je Google-script of Worker (alleen nodig als de browser Moneybird weigert)</span><input name="mbproxy" inputmode="url" placeholder="${esc(suggestedProxy() || 'https://script.google.com/macros/s/…/exec')}" value="${esc(mb.proxy)}" autocomplete="off" autocapitalize="off"></label>
    <p class="err" role="alert" hidden></p>
    <div class="actions"><button class="btn" type="submit"${mb.busy ? ' disabled' : ''}>Verbind met Moneybird</button></div></form>`;
}

function accountRows(mb) {
  const chosen = mb.form?.accountIds;
  const rows = [];
  for (const admin of mb.admins) {
    for (const account of mb.accounts[admin.id] ?? []) {
      const euro = account.currency === 'EUR';
      const label = `${mb.admins.length > 1 ? `${admin.name}: ` : ''}${account.name}${account.last4 ? ` …${account.last4}` : ''}${euro ? '' : ` (${account.currency || 'valuta onbekend'}, niet ondersteund)`}`;
      rows.push(`<label class="f check full"><input type="checkbox" name="account" value="${esc(account.id)}"${euro ? (!chosen || chosen.includes(account.id) ? ' checked' : '') : ' disabled'}><span>${esc(label)}</span></label>`);
    }
  }
  return rows.length ? `<fieldset class="full"><legend>Bankrekeningen</legend>${rows.join('')}</fieldset>` : '<p class="hint full">Er zijn geen bankrekeningen gevonden (of het token mag geen bankgegevens lezen). Banktransacties worden dan niet opgehaald.</p>';
}

function fetchForm(mb) {
  // After a fetch was started the form shows what was chosen, not the defaults (see submitMoneybirdFetch).
  const chosen = mb.form ?? { administration: mb.admins[0].id, since: defaultMoneybirdSince(), contacts: true, sales: true, purchases: true, bank: true };
  const admins = opt(mb.admins.map((a) => [a.id, a.name]), chosen.administration);
  return `<form class="form" data-form="mbfetch" novalidate>
    ${selectField('Administratie', 'administration', admins)}
    <label class="f"><span>Vanaf</span><input type="date" name="since" value="${esc(chosen.since)}"></label>
    ${checkField('Contacten', 'contacts', chosen.contacts, true)}
    ${checkField('Verkoopfacturen', 'sales', chosen.sales, true)}
    ${checkField('Inkoopfacturen en bonnen (kosten)', 'purchases', chosen.purchases, true)}
    ${checkField('Banktransacties', 'bank', chosen.bank, true)}
    ${accountRows(mb)}
    <p class="err" role="alert" hidden></p>
    <div class="actions"><button class="btn" type="submit"${mb.busy ? ' disabled' : ''}>Haal op uit Moneybird</button><button class="btn ghost" type="button" data-act="mb-forget"${mb.busy ? ' disabled' : ''}>Vergeet token</button></div></form>`;
}

const count = (n, one, many) => `${n} ${n === 1 ? one : many}`;

function planView(mb) {
  const { plan } = mb;
  const money = (list) => formatMoney(list.reduce((sum, e) => sum + e.amount, 0));
  const rows = [];
  if (plan.sales.length) rows.push(`<li><b>${count(plan.sales.length, 'verkoopfactuur', 'verkoopfacturen')}</b><span class="sub">samen ${money(plan.sales)} excl. btw · ${plan.sales.filter((s) => s.status === 'paid').length} betaald, ${plan.sales.filter((s) => s.status !== 'paid').length} openstaand</span></li>`);
  if (plan.expenses.length) rows.push(`<li><b>${count(plan.expenses.length, 'uitgave', 'uitgaven')}</b><span class="sub">samen ${money(plan.expenses)} incl. btw · ${plan.expenses.filter((s) => s.status === 'open').length} nog niet betaald</span></li>`);
  if (plan.bank.length) rows.push(`<li><b>${count(plan.bank.length, 'bankregel', 'bankregels')}</b><span class="sub">${count(plan.bank.filter((l) => l.links.length && !l.unresolved).length, 'regel hoort', 'regels horen')} in Moneybird bij een factuur. Waar dat kan koppelt Lumika ze meteen; de rest koppel je op de pagina Bank.</span></li>`);
  if (plan.contacts.length) rows.push(`<li><b>${count(plan.contacts.length, 'contact', 'contacten')}</b><span class="sub">nieuwe contacten, of bestaande waar iets leeg was; ingevulde gegevens worden nooit overschreven.</span></li>`);
  const known = plan.known.sales + plan.known.expenses + plan.known.bank + plan.known.contacts;
  const empty = rows.length ? '' : '<p class="hint">Er is niets nieuws om te boeken.</p>';

  const warned = [...plan.sales, ...plan.expenses].filter((item) => item.warnings.length);
  const warnings = warned.length
    ? `<details class="panel"><summary><b>${count(warned.length, 'boeking met een aandachtspunt', 'boekingen met een aandachtspunt')}</b></summary><ul class="implist">${warned
        .map((item) => `<li><b>${esc(item.number || item.party)}</b> · ${esc(formatDate(item.date))} · ${esc(item.party)}<span class="sub hint warn">${item.warnings.map(esc).join('<br>')}</span></li>`)
        .join('')}</ul></details>`
    : '';

  const groups = new Map();
  for (const item of plan.skipped) groups.set(item.group, [...(groups.get(item.group) ?? []), item]);
  // Per group first the reasons with their numbers (no names), then the lines themselves behind a click.
  const reasonsOf = (items) => [...items.reduce((map, i) => map.set(i.reason, (map.get(i.reason) ?? 0) + 1), new Map())].sort((a, b) => b[1] - a[1]);
  const skipped = plan.skipped.length
    ? `<section class="sec"><h4>Overgeslagen (${plan.skipped.length})</h4><p class="hint">Dit is niet overgenomen, omdat het niet netjes in Lumika past. Er is niets gegokt. Zeg het als je iets hiervan wilt laten ondersteunen.</p>${[...groups]
        .map(([group, items]) => `<div class="panel" data-group="${esc(group)}"><p><b>${esc(group)}</b> (${items.length})</p><ul class="hint">${reasonsOf(items).map(([reason, n]) => `<li>${n} × ${esc(reason)}</li>`).join('')}</ul><details><summary>Toon de ${count(items.length, 'regel', 'regels')}</summary><ul class="implist">${items.map((i) => `<li><b>${esc(i.label)}</b><span class="sub">${esc(i.reason)}</span></li>`).join('')}</ul></details></div>`)
        .join('')}</section>`
    : '';
  const stats = plan.stats?.some((stat) => stat.total)
    ? `<details class="panel"><summary><b>Wat Moneybird meestuurde</b> (alleen aantallen)</summary><ul class="hint">${plan.stats
        .filter((stat) => stat.total)
        .map((stat) => `<li><b>${esc(stat.group)}</b>: ${count(stat.total, 'document', 'documenten')}. Status: ${stat.states.map(([state, n]) => `${n} × ${esc(state)}`).join(', ')}. Betalingen: ${stat.withOwnPayments} met een betaling op het document zelf, ${stat.withBankPayments} met een betaling via een banktransactie, ${stat.withoutPayments} zonder betaling.</li>`)
        .join('')}</ul></details>`
    : '';

  const notes = [
    ...plan.notes,
    ...(known ? [`${count(known, 'onderdeel staat', 'onderdelen staan')} al in Lumika en ${known === 1 ? 'wordt' : 'worden'} niet nog eens geboekt.`] : []),
    ...(plan.ignored.drafts ? [`${count(plan.ignored.drafts, 'conceptfactuur is', 'conceptfacturen zijn')} niet meegenomen.`] : []),
  ];
  const total = plan.sales.length + plan.expenses.length + plan.bank.length + plan.contacts.length;
  return `<h4>Controlelijst: ${esc(mb.administration)}</h4><ul class="implist">${rows.join('')}</ul>${empty}${warnings}${skipped}${stats}
    <ul class="hint">${notes.map((n) => `<li>${esc(n)}</li>`).join('')}</ul>
    <div class="btnrow"><button class="btn" type="button" data-act="mb-apply"${total ? '' : ' disabled'}>Boek dit in Lumika</button><button class="btn ghost" type="button" data-act="mb-reset">Opnieuw beginnen</button></div>`;
}

export function moneybirdView() {
  const mb = moneybirdState();
  const body = mb.plan ? planView(mb) : mb.admins ? fetchForm(mb) : connectForm(mb);
  return `<section class="sec"><h3>Moneybird</h3><p class="hint">Laad je contacten, facturen, kosten en banktransacties uit Moneybird. Er wordt niets geboekt voordat jij de lijst hebt bevestigd.</p>${GUIDE}${status(mb)}${body}</section>`;
}
