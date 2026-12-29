// Proposals from the assistant: a soort (category) and a btw rate for costs that still say "Overig", and for bank payments
// that have no booking yet. The model only suggests; every answer is checked against the allowed lists here, and
// nothing is changed before the person has looked at each line and confirmed (see ui/ai.js).
//
// Only a short name, a short description and the amount of each line go into the prompt (see mask.js): no account numbers,
// no addresses, no customers.

import { BASE_CATEGORIES, VAT_RATES } from '../../constants.js';
import { formatMoney } from '../../core/money.js';
import { categoriesFor } from '../../modules/registry.js';
import { bookExpenseFor, findLine } from '../bank-lines.js';
import { maskText } from './mask.js';

/** Most lines looked at in one go, and per question to the model: a small model does better with a few lines at a time. */
export const MAX_CANDIDATES = 40;
export const BATCH_SIZE = 5;

const HINTS = {
  'Huisvesting en kantoor': 'huur, kantoor, energie, internet thuis',
  'Software en abonnementen': 'software, apps, hosting, domeinnamen, webshop-abonnement',
  'Inkoop en materiaal': 'inkoop van producten of grondstoffen, verpakking, verzendmateriaal',
  'Reis en vervoer': 'brandstof, parkeren, openbaar vervoer, vliegtickets, verzendkosten',
  Marketing: 'advertenties, Google Ads, Meta, drukwerk, reclame',
  Bankkosten: 'kosten van de bank, betaalprovider of transactiekosten',
  Verzekeringen: 'verzekeringspremies',
  'Advies en administratie': 'boekhouder, juridisch advies, kamer van koophandel',
  Apparatuur: 'computers, telefoons, gereedschap en andere duurzame spullen',
  Overig: 'alleen als niets anders past of als je het niet zeker weet',
};

/** Costs that still have the catch-all soort, newest first. Each is `{key, kind: 'exp', ...}`. */
export function expenseCandidates(data) {
  return data.entries
    .filter((e) => e.type === 'exp' && (e.cat || 'Overig') === 'Overig')
    .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0))
    .slice(0, MAX_CANDIDATES)
    .map((e) => ({ key: `exp:${e.id}`, kind: 'exp', ref: e.id, date: e.date, party: e.party, desc: e.desc, amount: e.amount, vatRate: e.vatRate }));
}

/** Payments (money out) without a booking yet, newest first. Each is `{key, kind: 'bank', ...}`. */
export function bankCandidates(data) {
  return data.bankLines
    .filter((l) => l.status === 'open' && l.amount < 0)
    .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0))
    .slice(0, MAX_CANDIDATES)
    .map((l) => ({ key: `bank:${l.id}`, kind: 'bank', ref: l.id, date: l.date, party: l.name, desc: l.desc, amount: -l.amount, vatRate: 21 }));
}

const ruleLine = (category) => `- ${category}: ${HINTS[category] ?? 'zie de naam'}`;

/** The question for one batch: the system text, the numbered lines and the JSON schema the answer must fit. */
export function buildBatchPrompt(items, categories) {
  const system = [
    'Je helpt met de boekhouding van een Nederlandse zzp-ondernemer. Je krijgt genummerde kostenposten.',
    'Kies voor elke post de beste soort uit de lijst en het btw-tarief dat in het bedrag zit (21, 9 of 0).',
    'Soorten:',
    ...categories.map(ruleLine),
    'Btw-tarieven: 21 voor de meeste kosten. 9 voor eten en drinken, boeken en openbaar vervoer. 0 voor verzekeringen, bankkosten, belasting en leveranciers die geen Nederlandse btw rekenen. Weet je het niet, kies dan 21.',
    'Gebruik alleen de gegeven nummers. Antwoord alleen met JSON.',
  ].join('\n');
  const user = items.map((item, nr) => `${nr}. leverancier: "${maskText(item.party, 60)}"; omschrijving: "${maskText(item.desc, 100)}"; bedrag: ${formatMoney(item.amount)}`).join('\n');
  const schema = JSON.stringify({
    type: 'object',
    properties: {
      results: {
        type: 'array',
        items: {
          type: 'object',
          properties: { nr: { type: 'integer' }, soort: { type: 'string', enum: categories }, btw: { type: 'integer', enum: VAT_RATES } },
          required: ['nr', 'soort', 'btw'],
        },
      },
    },
    required: ['results'],
  });
  return { system, user, schema };
}

/**
 * Reads the model's answer for one batch. Anything that is not exactly an allowed soort and btw rate for a number
 * in this batch is dropped. Returns a Map from the number to `{cat, vat}`.
 */
export function parseBatchAnswer(text, batchSize, categories) {
  const found = new Map();
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    return found;
  }
  const list = Array.isArray(parsed) ? parsed : parsed?.results;
  if (!Array.isArray(list)) return found;
  for (const row of list) {
    const nr = row?.nr;
    if (!Number.isInteger(nr) || nr < 0 || nr >= batchSize || found.has(nr)) continue;
    if (typeof row.soort !== 'string' || !categories.includes(row.soort)) continue;
    const vat = VAT_RATES.includes(row.btw) ? row.btw : null;
    found.set(nr, { cat: row.soort, vat });
  }
  return found;
}

/**
 * Asks the engine about all candidates, a few at a time. `ask({system, user, schema})` returns the answer text.
 * A line the model gives no usable answer for, or "Overig", gets no proposal. A failing question ends the run with
 * what was found so far, plus the error.
 * @returns {Promise<{proposals: object[], error: Error|null}>}
 */
export async function proposeFor(data, candidates, ask, { onProgress, isCancelled = () => false } = {}) {
  const categories = categoriesFor(data, BASE_CATEGORIES);
  const proposals = [];
  let error = null;
  for (let start = 0; start < candidates.length; start += BATCH_SIZE) {
    if (isCancelled()) break;
    const batch = candidates.slice(start, start + BATCH_SIZE);
    onProgress?.(start, candidates.length);
    let text;
    try {
      text = await ask(buildBatchPrompt(batch, categories));
    } catch (e) {
      error = e;
      break;
    }
    const answers = parseBatchAnswer(text, batch.length, categories);
    batch.forEach((item, nr) => {
      const answer = answers.get(nr);
      if (!answer || answer.cat === 'Overig') return;
      proposals.push({ ...item, cat: answer.cat, vat: item.kind === 'bank' ? (data.company.kor ? 0 : answer.vat ?? 21) : item.vatRate });
    });
  }
  onProgress?.(candidates.length, candidates.length);
  return { proposals, error };
}

/**
 * Puts the chosen proposals in the data. `picks` is `[{key, kind, ref, cat, vat}]` as the person left them in the list.
 * Anything that changed in the meantime (a booking that is gone, a soort that was set by hand, a line that got linked) is skipped.
 * @returns {{changed: number, booked: number, skipped: number}}
 */
export function applyProposals(data, picks) {
  const categories = categoriesFor(data, BASE_CATEGORIES);
  const result = { changed: 0, booked: 0, skipped: 0 };
  for (const pick of picks) {
    if (!categories.includes(pick.cat)) {
      result.skipped += 1;
    } else if (pick.kind === 'exp') {
      const entry = data.entries.find((e) => e.id === pick.ref && e.type === 'exp');
      if (!entry || (entry.cat || 'Overig') !== 'Overig') {
        result.skipped += 1;
      } else {
        entry.cat = pick.cat;
        result.changed += 1;
      }
    } else {
      const line = findLine(data, pick.ref);
      const vat = VAT_RATES.includes(pick.vat) ? pick.vat : 21;
      if (!line || line.status !== 'open' || line.amount >= 0) {
        result.skipped += 1;
      } else if (bookExpenseFor(data, pick.ref, { party: line.name, desc: line.desc, cat: pick.cat, vatRate: vat }).ok) {
        result.booked += 1;
      } else {
        result.skipped += 1;
      }
    }
  }
  return result;
}
