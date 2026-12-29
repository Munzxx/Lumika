// The assistant page: turn the model on (it runs on this device), look at proposals, ask a question about the figures.

import { BASE_CATEGORIES, VAT_RATES } from '../../constants.js';
import { formatDate } from '../../core/dates.js';
import { esc } from '../../core/escape.js';
import { formatMoney } from '../../core/money.js';
import { MODELS, modelById } from '../../ai/client.js';
import { categoriesFor } from '../../modules/registry.js';
import { opt } from '../components/html.js';
import { aiState } from '../ai.js';

const INTRO = `<p class="hint">De assistent is een klein AI-model dat op je eigen apparaat draait. Je gegevens gaan niet naar een ander of een bedrijf: alleen het model zelf wordt eenmalig gedownload. Hij stelt voor en beantwoordt vragen; er verandert niets zonder jouw klik. Bedragen en totalen rekent Lumika zelf uit, het model verwoordt ze alleen. Een klein model kan zich vergissen, dus controleer wat het voorstelt.</p>`;

function status(ai) {
  const error = ai.error ? `<p class="err" role="alert">${esc(ai.error)}</p>` : '';
  const note = ai.note ? `<p class="hint ok" role="status">${esc(ai.note)}</p>` : '';
  const busy = ai.busy ? `<div role="status"><progress data-ai-progress max="100" value="${Math.round(ai.progress * 100)}" style="width:100%"></progress><p class="hint" data-ai-step>${esc(ai.step)}</p></div>` : '';
  return `${error}${note}${busy}`;
}

function setup(ai) {
  const model = modelById(ai.model);
  const choices = opt(MODELS.map((m) => [m.id, `${m.label}: ${m.note}`]), ai.model);
  const select = `<label class="f"><span>Model</span><select data-ai="model"${ai.busy || ai.status === 'confirm' ? ' disabled' : ''}>${choices}</select></label>`;
  const sizes = `<p class="hint">Ongeveer ${esc(model.download)} downloaden en ongeveer ${esc(model.gpu)} geheugen van je grafische chip nodig. Werkt het beste op een computer met Chrome of Edge; op een telefoon is het zwaar en lukt het niet altijd.</p>`;
  if (ai.status === 'confirm') {
    return `${select}<p class="hint warn">Het model (ongeveer ${esc(model.download)}) wordt nu eenmalig gedownload van huggingface.co, met de programmacode die erbij hoort van raw.githubusercontent.com. Er gaat niets van jou naar die sites toe, behalve dat je verbinding de bestanden ophaalt. Daarna blijft het model in je browser bewaard.</p>
      <div class="btnrow"><button class="btn" type="button" data-act="ai-download"${ai.busy ? ' disabled' : ''}>Download het model</button><button class="btn ghost" type="button" data-act="ai-cancel">Annuleren</button></div>`;
  }
  return `${select}${sizes}<div class="btnrow"><button class="btn" type="button" data-act="ai-on"${ai.busy ? ' disabled' : ''}>Zet de assistent aan</button></div>`;
}

function proposalRow(ai, p, categories, kor) {
  const key = esc(p.key);
  const cat = categories.includes(p.cat) ? categories : [...categories, p.cat];
  const vat = p.kind === 'bank' && !kor ? `<label class="f"><span>Btw</span><select data-ai="vat" data-key="${key}">${opt(VAT_RATES.map((v) => [v, `${v}%`]), p.vat)}</select></label>` : '';
  const what = p.kind === 'bank' ? 'Betaling zonder boeking: wordt een uitgave' : `Uitgave, nu "Overig"`;
  return `<li><label class="pickrow"><input type="checkbox" data-ai="pick" data-key="${key}"${p.picked ? ' checked' : ''} aria-label="Overnemen"><span class="grow"><b>${esc(p.party || p.desc || 'Onbekend')}</b><span class="sub">${esc(formatDate(p.date))} · ${esc(p.desc || '')} · ${formatMoney(p.amount)} · ${what}</span></span></label>
    <label class="f"><span>Soort</span><select data-ai="cat" data-key="${key}">${opt(cat.map((c) => [c, c]), p.cat)}</select></label>${vat}</li>`;
}

function proposals(ai, ctx) {
  const list = ai.proposals ?? [];
  const head = `<p class="hint">Kijk per regel of het klopt. Pas de soort aan waar nodig, vink aan wat je wilt overnemen en bevestig onderaan.${ai.scan ? ` (${esc(ai.scan)})` : ''}</p>`;
  if (!list.length) return '';
  const categories = categoriesFor(ctx.data, BASE_CATEGORIES);
  return `${head}<form class="form" data-form="aiapply" novalidate><ul class="implist full">${list.map((p) => proposalRow(ai, p, categories, ctx.kor)).join('')}</ul>
    <p class="err" role="alert" hidden></p><div class="actions"><button class="btn" type="submit">Neem aangevinkte voorstellen over</button><button class="btn ghost" type="button" data-act="ai-pick-all">Alles aan of uit</button></div></form>`;
}

function question(ai) {
  const answer = ai.answer
    ? `<div class="panel" data-ai-answer><p><b>${esc(ai.answer.question)}</b></p><p>${esc(ai.answer.text)}</p><p class="hint">Dit antwoord komt van een klein model en kan fout zijn. Controleer het met de cijfers hieronder of met de rapporten.</p><details><summary>Cijfers die Lumika meegaf</summary><ul class="hint">${ai.answer.facts.map((f) => `<li>${esc(f)}</li>`).join('')}</ul></details></div>`
    : '';
  return `<form class="form" data-form="aiask" novalidate><label class="f span2"><span>Vraag over je cijfers</span><input name="question" maxlength="300" value="${esc(ai.question)}" placeholder="Bijvoorbeeld: hoeveel btw moet ik in kwartaal 3 betalen?" autocomplete="off"></label>
    <p class="err" role="alert" hidden></p><div class="actions"><button class="btn" type="submit"${ai.busy ? ' disabled' : ''}>Vraag het</button></div></form>${answer}`;
}

export function viewAssistant(ctx) {
  const ai = aiState();
  const ready = ai.status === 'ready';
  const body = ready
    ? `<div class="btnrow"><button class="btn" type="button" data-act="ai-scan"${ai.busy ? ' disabled' : ''}>Zoek voorstellen</button>${ai.busy ? '<button class="btn ghost" type="button" data-act="ai-stop">Stop</button>' : ''}<button class="btn ghost" type="button" data-act="ai-off"${ai.busy ? ' disabled' : ''}>Zet de assistent uit</button><button class="btn ghost" type="button" data-act="ai-remove"${ai.busy ? ' disabled' : ''}>Verwijder het model van dit apparaat</button></div>
      <p class="hint">"Zoek voorstellen" kijkt naar uitgaven met de soort Overig en naar betalingen van de bank zonder boeking. Alleen leverancier, omschrijving (zonder rekeningnummers) en bedrag gaan naar het model.</p>${status(ai)}${proposals(ai, ctx)}${question(ai)}`
    : `${status(ai)}${ai.status === 'unsupported' ? '' : setup(ai)}`;
  return `<section class="sec"><h3>Assistent</h3>${INTRO}${body}</section>`;
}
