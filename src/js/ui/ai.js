// Controller of the assistant page. The model runs on this device (see src/ai/engine.js); nothing here sends text anywhere.
// The assistant only proposes: a list the person goes through, and a confirmation, before any booking changes
// (the same pattern as the Moneybird check list). Figures in answers come from Lumika's own calculations (domain/ai/facts.js).

import { applyProposals, bankCandidates, expenseCandidates, proposeFor } from '../domain/ai/propose.js';
import { buildFacts, buildQuestionPrompt } from '../domain/ai/facts.js';
import { DEFAULT_MODEL, MODELS, failureMessage, loadHost, unsupportedMessage, watchBlocked } from '../ai/client.js';
import { VAT_RATES } from '../constants.js';
import { store } from '../store/instance.js';
import { buildContext } from './context.js';
import { render } from './render.js';
import { state } from './state.js';

const MODEL_KEY = 'lumika.ai.model';

function savedModel() {
  try {
    const id = localStorage.getItem(MODEL_KEY);
    return MODELS.some((m) => m.id === id) ? id : DEFAULT_MODEL;
  } catch {
    return DEFAULT_MODEL;
  }
}

/**
 * status: 'idle' (off) | 'confirm' (waiting for "download?") | 'unsupported' | 'ready'.
 * `busy` is set while the engine is being loaded or asked something.
 */
export const aiState = () =>
  (state.ai ??= { status: 'idle', busy: false, model: savedModel(), progress: 0, step: '', error: '', note: '', proposals: null, cancel: false, question: '', answer: null, scan: '' });

const setProgress = (ai, progress, step) => {
  ai.progress = progress;
  ai.step = step;
  // Only the bar is touched, so a download does not redraw the whole page many times a second.
  const bar = document.querySelector('[data-ai-progress]');
  if (bar) bar.value = Math.round(progress * 100);
  const text = document.querySelector('[data-ai-step]');
  if (text) text.textContent = step;
};

/** Checks the device and the cache; when the model has to be downloaded, asks first. */
async function begin(skipConfirm) {
  const ai = aiState();
  if (ai.busy) return;
  Object.assign(ai, { busy: true, error: '', note: '', step: 'Controleren…', progress: 0 });
  render();
  const watch = watchBlocked();
  try {
    const engine = await loadHost();
    const check = await engine.preflight();
    if (!check.ok) {
      ai.status = 'unsupported';
      ai.error = unsupportedMessage(check.reason);
      return;
    }
    if (!skipConfirm && !(await engine.isCached(ai.model))) {
      ai.status = 'confirm';
      return;
    }
    ai.step = 'Model laden…';
    render();
    await engine.load({ modelId: ai.model, onProgress: ({ progress }) => setProgress(ai, progress, `Model downloaden en laden… ${Math.round(progress * 100)}%`) });
    ai.status = 'ready';
  } catch (error) {
    ai.status = 'idle';
    ai.error = failureMessage(error, watch.list());
  } finally {
    watch.stop();
    ai.busy = false;
    render();
  }
}

/** One question to the engine, with the answer schema when there is one. Without grammar support it is asked again without it. */
async function askEngine(prompt, maxTokens) {
  const engine = await loadHost();
  try {
    return await engine.complete({ ...prompt, maxTokens });
  } catch (error) {
    if (!prompt.schema || aiState().cancel) throw error;
    return engine.complete({ system: prompt.system, user: prompt.user, maxTokens });
  }
}

async function scan() {
  const ai = aiState();
  if (ai.busy || ai.status !== 'ready') return;
  const { data } = store;
  const candidates = [...expenseCandidates(data), ...bankCandidates(data)];
  Object.assign(ai, { error: '', note: '', proposals: null, cancel: false });
  if (!candidates.length) {
    ai.note = 'Er is niets om voor te stellen: geen uitgaven met de soort Overig en geen betalingen zonder boeking.';
    render();
    return;
  }
  ai.busy = true;
  ai.step = `Regel 1 van ${candidates.length}…`;
  render();
  const watch = watchBlocked();
  try {
    const { proposals, error } = await proposeFor(data, candidates, (prompt) => askEngine(prompt, 400), {
      onProgress: (done, total) => setProgress(ai, total ? done / total : 1, `Regel ${Math.min(done + 1, total)} van ${total}…`),
      isCancelled: () => ai.cancel,
    });
    ai.proposals = proposals.map((p) => ({ ...p, picked: false }));
    ai.scan = `${candidates.length} regels bekeken`;
    if (error) ai.error = failureMessage(error, watch.list());
    else if (ai.cancel) ai.note = 'Gestopt.';
    else if (!proposals.length) ai.note = 'Geen voorstellen: de assistent wist bij geen enkele regel een betere soort.';
  } catch (error) {
    ai.error = failureMessage(error, watch.list());
  } finally {
    watch.stop();
    ai.busy = false;
    render();
  }
}

/** Form "aiask": a question about the figures. */
export function submitAiQuestion(form) {
  const ai = aiState();
  if (ai.busy || ai.status !== 'ready') return undefined;
  const question = form.get('question');
  if (question === '') return { error: 'Typ eerst een vraag.' };
  Object.assign(ai, { question, error: '', note: '', answer: null, cancel: false, busy: true, step: 'De assistent denkt na…', progress: 0 });
  render();
  const facts = buildFacts(buildContext());
  const watch = watchBlocked();
  askEngine(buildQuestionPrompt(question, facts), 350)
    .then((text) => {
      ai.answer = { question, text: text.trim() || 'Ik kon geen antwoord geven.', facts };
    })
    .catch((error) => {
      ai.error = failureMessage(error, watch.list());
    })
    .finally(() => {
      watch.stop();
      ai.busy = false;
      render();
    });
  return undefined;
}

/** Form "aiapply": book the proposals that are ticked, after a confirmation. */
export function submitAiApply() {
  const ai = aiState();
  const picks = (ai.proposals ?? []).filter((p) => p.picked);
  if (!picks.length) return { error: 'Vink eerst minstens één voorstel aan.' };
  const exp = picks.filter((p) => p.kind === 'exp').length;
  const bank = picks.length - exp;
  const parts = [];
  if (exp) parts.push(`de soort van ${exp === 1 ? 'één uitgave' : `${exp} uitgaven`} aanpassen`);
  if (bank) parts.push(`${bank === 1 ? 'één betaling' : `${bank} betalingen`} als uitgave boeken`);
  return {
    confirm: {
      message: `${parts.join(' en ')}? Controleer de soorten in de lijst nog eens: de assistent kan zich vergissen.`,
      apply: () => {
        const result = applyProposals(store.data, picks);
        const done = new Set(picks.map((p) => p.key));
        ai.proposals = ai.proposals.filter((p) => !done.has(p.key));
        ai.note = `${result.changed} soort${result.changed === 1 ? '' : 'en'} aangepast, ${result.booked} ${result.booked === 1 ? 'betaling' : 'betalingen'} geboekt${result.skipped ? `, ${result.skipped} overgeslagen (er was intussen iets veranderd)` : ''}.`;
        return { message: 'Voorstellen overgenomen' };
      },
    },
  };
}

/** A change in the proposals list or the model choice (data-ai on the field). */
export function onAiField(target) {
  const ai = aiState();
  const kind = target.dataset.ai;
  if (kind === 'model') {
    if (ai.busy || ai.status === 'ready' || !MODELS.some((m) => m.id === target.value)) return;
    ai.model = target.value;
    ai.status = 'idle';
    try {
      localStorage.setItem(MODEL_KEY, ai.model);
    } catch {
      /* blocked storage: the choice only lasts for this visit */
    }
    render();
    return;
  }
  const proposal = ai.proposals?.find((p) => p.key === target.dataset.key);
  if (!proposal) return;
  if (kind === 'pick') proposal.picked = target.checked;
  else if (kind === 'cat') proposal.cat = target.value;
  else if (kind === 'vat' && VAT_RATES.includes(Number(target.value))) proposal.vat = Number(target.value);
}

export const AI_ACTIONS = {
  'ai-on': () => begin(false),
  'ai-download': () => begin(true),
  'ai-cancel': () => {
    const ai = aiState();
    ai.status = 'idle';
    render();
  },
  'ai-stop': async () => {
    const ai = aiState();
    ai.cancel = true;
    try {
      (await loadHost()).interrupt();
    } catch {
      /* nothing is running */
    }
  },
  'ai-off': async () => {
    const ai = aiState();
    if (ai.busy) return;
    try {
      await (await loadHost()).unload();
    } catch {
      /* it was not loaded */
    }
    Object.assign(ai, { status: 'idle', error: '', note: '', proposals: null, answer: null });
    render();
  },
  'ai-remove': () => {
    const ai = aiState();
    if (ai.busy) return;
    state.pending = {
      message: 'Het model wordt van dit apparaat verwijderd. Je kunt het later opnieuw downloaden. Doorgaan?',
      apply: () => {
        (async () => {
          try {
            await (await loadHost()).removeModel(ai.model);
            Object.assign(ai, { status: 'idle', error: '', note: 'Het model is verwijderd.', proposals: null, answer: null });
          } catch (error) {
            ai.error = failureMessage(error);
          }
          render();
        })();
        return { message: 'Model wordt verwijderd' };
      },
    };
    render();
  },
  'ai-scan': () => scan(),
  'ai-pick-all': () => {
    const ai = aiState();
    const all = (ai.proposals ?? []).every((p) => p.picked);
    for (const p of ai.proposals ?? []) p.picked = !all;
    render();
  },
};
