// The bank link section of the import page: connect with bunq, choose an account, fetch transactions.

import { formatDate } from '../../core/dates.js';
import { esc } from '../../core/escape.js';
import { amsterdamDay } from '../../bank/bunq.js';
import { loadLink } from '../../store/bank-link.js';
import { bankState, defaultSince } from '../bank.js';
import { opt, selectField } from '../components/html.js';

const STEPS = `<details class="panel guide"><summary><b>Zo koppel je bunq</b></summary>
  <ol class="hint">
    <li>Zet eenmalig de Lumika-Worker online. Dat is een klein gratis programmaatje dat je bunq-aanroepen doorgeeft; het bewaart niets. De stappen staan in <code>worker/README.md</code> in je GitHub-map.</li>
    <li>Maak in de bunq-app een API-sleutel (bij Profiel, Beveiliging en instellingen, Ontwikkelaars; de namen kunnen iets verschillen). Kies dat de sleutel vanaf elk IP-adres mag werken, want de Worker heeft geen vast adres.</li>
    <li>Vul hieronder het adres van de Worker en de sleutel in. De sleutel blijft in deze browser en gaat alleen naar bunq, via de Worker.</li>
  </ol>
  <p class="hint">Lumika leest alleen mee: er kan niets mee worden betaald of overgemaakt.</p></details>`;

const status = (bank) => `${bank.error ? `<p class="err" role="alert">${esc(bank.error)}</p>` : ''}${bank.note ? `<p class="hint ok" role="status">${esc(bank.note)}</p>` : ''}${bank.busy ? '<p class="hint" role="status">Bezig met bunq…</p>' : ''}`;

function connectForm(bank) {
  return `<form class="form" data-form="bankconnect" novalidate autocomplete="off">
    <label class="f span2"><span>Adres van de Worker</span><input name="proxy" inputmode="url" placeholder="https://lumika-bunq-proxy.jouwnaam.workers.dev" value="${esc(bank.draftProxy)}" autocomplete="off" autocapitalize="off"></label>
    <label class="f span2"><span>bunq API-sleutel</span><input name="apikey" type="password" value="${esc(bank.draftKey)}" autocomplete="off" autocapitalize="off" spellcheck="false"></label>
    <p class="err" role="alert" hidden></p>
    <div class="actions"><button class="btn" type="submit"${bank.busy ? ' disabled' : ''}>Koppel bunq</button></div></form>`;
}

function fetchForm(link, bank, ctx) {
  const options = link.accounts.map((a) => [a.id, `${a.description}${a.last4 ? ` …${a.last4}` : ''}${a.currency !== 'EUR' ? ` (${a.currency}, niet ondersteund)` : ''}`]);
  const chosen = link.accountId ?? link.accounts.find((a) => a.currency === 'EUR')?.id ?? '';
  const host = (() => {
    try {
      return new URL(link.proxy).host;
    } catch {
      return link.proxy;
    }
  })();
  const check = bank.latest
    ? `<p class="hint">Nieuwste transactie in het antwoord van bunq: <b>${esc(bank.latest)}</b>, in Lumika dus ${esc(formatDate(amsterdamDay(bank.latest) || ctx.today))}. Klopt dat niet met je bunq-app? Zeg het, dan pas ik de tijdzone aan.</p>`
    : '';
  const disconnect = ctx.state.confirm === 'bank-disconnect'
    ? '<span class="muted sm">Zeker?</span> <button class="link danger" type="button" data-act="bank-disconnect-yes">Ja, ontkoppel</button> <button class="link" type="button" data-act="bank-disconnect-no">Nee</button>'
    : '<button class="link danger" type="button" data-act="bank-disconnect">Ontkoppel</button>';
  return `<p class="hint">Gekoppeld via <b>${esc(host)}</b>${link.lastFetch ? `. Laatst opgehaald op ${esc(formatDate(link.lastFetch))}` : ''}.</p>
    <form class="form" data-form="bankfetch" novalidate>
      ${selectField('Rekening', 'account', opt(options, chosen))}
      <label class="f"><span>Vanaf</span><input type="date" name="since" value="${esc(defaultSince(link))}"></label>
      <p class="err" role="alert" hidden></p>
      <div class="actions"><button class="btn" type="submit"${bank.busy ? ' disabled' : ''}>Transacties ophalen</button><button class="btn ghost" type="button" data-act="bank-refresh"${bank.busy ? ' disabled' : ''}>Rekeningen verversen</button>${disconnect}</div></form>${check}`;
}

export function bankLinkView(ctx) {
  const bank = bankState();
  const link = loadLink();
  const body = link ? fetchForm(link, bank, ctx) : `${STEPS}${connectForm(bank)}`;
  return `<section class="sec"><h3>Bankkoppeling (bunq)</h3><p class="hint">Haal je transacties rechtstreeks uit bunq, zonder bestand. Ze komen in dezelfde controlelijst als een bankbestand; er wordt niets geboekt voordat jij dat bevestigt.</p>${status(bank)}${body}</section>`;
}
