// Controller of the import page: reads the chosen files into memory, keeps the person's choices and
// books the selected lines. Nothing is stored until the person confirms in the check list.

import { BASE_CATEGORIES, IMPORT_RULE_ACTIONS, MAX_IMPORT_CHARS } from '../constants.js';
import { today } from '../core/clock.js';
import { newId } from '../core/ids.js';
import { applyPlan } from '../domain/import/apply.js';
import { emptySources, ingestBankWithMapping, ingestText } from '../domain/import/ingest.js';
import { effective, buildPlan, SOURCE_BUSINESS, SOURCE_PRIVATE, validatePlan } from '../domain/import/plan.js';
import { MAPPING_FIELDS } from '../domain/import/bank.js';
import { categoriesFor } from '../modules/registry.js';
import { store } from '../store/instance.js';
import { render } from './render.js';
import { state } from './state.js';

export function importer() {
  if (!state.importer) state.importer = { sources: emptySources(), decisions: {}, results: [], mappings: [], error: '' };
  return state.importer;
}

export const importCategories = () => categoriesFor(store.data, BASE_CATEGORIES);

/** The plan for what has been read so far, or null when nothing has been read. */
export function currentPlan() {
  const imp = importer();
  if (imp.sources.files.length === 0) return null;
  return buildPlan({ sources: imp.sources, data: store.data, today: today() });
}

/** Whether an item would be booked with the current choices. */
export function isSelected(item, decisions) {
  if (item.known) return false;
  const decision = effective(item, decisions);
  if (!decision.include) return false;
  return item.kind !== 'bank' || decision.action !== 'drop';
}

function decode(buffer) {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buffer);
  } catch {
    return new TextDecoder('windows-1252').decode(buffer); // some banks still export in this encoding
  }
}

function readBuffer(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsArrayBuffer(file);
  });
}

/** Reads the chosen files one by one and adds them to the collected sources. */
export async function readImportFiles(files) {
  const imp = importer();
  imp.error = '';
  for (const file of files) {
    if (file.size > MAX_IMPORT_CHARS * 4) {
      imp.results.push({ name: file.name, ok: false, message: 'Dit bestand is te groot om te importeren' });
      continue;
    }
    try {
      const result = ingestText(imp.sources, file.name, decode(await readBuffer(file)));
      if (result.ok === 'mapping') {
        imp.mappings.push({ name: file.name, rows: result.rows, header: result.header, headerIndex: result.headerIndex, mapping: result.mapping });
      } else {
        imp.results.push({ name: file.name, ...result });
      }
    } catch {
      imp.results.push({ name: file.name, ok: false, message: 'Het bestand kon niet worden gelezen' });
    }
  }
  imp.decisions = {};
  render();
}

function keepScroll(draw) {
  const y = window.scrollY;
  draw();
  window.scrollTo(0, y);
}

const decisionOf = (imp, id) => (imp.decisions[id] ??= {});

/** A change of one control of the check list (data-imp="field", data-id="item or file"). */
export function handleImportChange(target) {
  const imp = importer();
  state.pending = null;
  imp.error = '';
  const { imp: field, id } = target.dataset;
  const value = target.type === 'checkbox' ? target.checked : target.value;
  if (field === 'role') {
    const file = imp.sources.bankFiles[Number(id)];
    if (file) file.role = value === 'private' ? 'private' : 'business';
    imp.decisions = {};
    keepScroll(render);
    return;
  }
  const decision = decisionOf(imp, id);
  if (field === 'include') decision.include = value;
  else if (field === 'action') {
    decision.action = value;
    decision.include = value !== 'drop';
  } else if (field === 'source') decision.source = value;
  else if (field === 'cat') decision.cat = value;
  else if (field === 'receipt') decision.receipt = value;
  else if (field === 'party') {
    decision.party = String(value).slice(0, 120);
    return; // typing needs no redraw
  }
  keepScroll(render);
}

function setAllSources(source) {
  const imp = importer();
  const plan = currentPlan();
  for (const item of plan?.items ?? []) {
    if (item.needsSource && !item.known) decisionOf(imp, item.id).source = source;
  }
  keepScroll(render);
}

const pluralBookings = (n) => `${n} ${n === 1 ? 'regel' : 'regels'}`;

function apply() {
  const imp = importer();
  const plan = currentPlan();
  if (!plan) return;
  const problems = validatePlan(plan, imp.decisions);
  const selected = plan.items.filter((item) => isSelected(item, imp.decisions));
  if (problems.length) {
    imp.error = problems.join(' ');
    render();
    return;
  }
  if (selected.length === 0) {
    imp.error = 'Er is niets geselecteerd om te boeken.';
    render();
    return;
  }
  imp.error = '';
  state.pending = {
    message: `Je boekt ${pluralBookings(selected.length)}. Wil je doorgaan? Je kunt ze daarna nog wijzigen of verwijderen.`,
    apply: () => {
      const created = applyPlan(store.data, plan, imp.decisions);
      state.importer = null;
      const parts = [
        created.inc && `${created.inc} ${created.inc === 1 ? 'verkoop' : 'verkopen'}`,
        created.exp && `${created.exp} ${created.exp === 1 ? 'uitgave' : 'uitgaven'}`,
        created.prv && `${created.prv} privéboeking${created.prv === 1 ? '' : 'en'}`,
        created.bank && `${created.bank} ${created.bank === 1 ? 'bankregel' : 'bankregels'}`,
        created.receipts && `${created.receipts} ${created.receipts === 1 ? 'bon gekoppeld' : 'bonnen gekoppeld'}`,
      ].filter(Boolean);
      return { message: parts.length ? `Geboekt: ${parts.join(', ')}` : 'Er was niets nieuws om te boeken' };
    },
  };
  render();
}

export const IMPORT_ACTIONS = {
  'imp-clear': () => {
    state.importer = null;
    render();
  },
  'imp-apply': apply,
  'imp-all-private': () => setAllSources(SOURCE_PRIVATE),
  'imp-all-business': () => setAllSources(SOURCE_BUSINESS),
  'imp-map-cancel': () => {
    importer().mappings.shift();
    render();
  },
};

/** Form "impmap": the person picked the columns of a bank file that was not recognised. */
export function submitImportMapping(form) {
  const imp = importer();
  const pending = imp.mappings[0];
  if (!pending) return { error: 'Er is geen bestand om te koppelen.' };
  const mapping = {};
  for (const [field] of MAPPING_FIELDS) {
    const raw = form.get(`col_${field}`);
    mapping[field] = raw === '' ? -1 : Number(raw);
  }
  const result = ingestBankWithMapping(imp.sources, pending.name, pending.rows, pending.headerIndex, mapping);
  if (!result.ok) return { error: result.message };
  imp.mappings.shift();
  imp.results.push({ name: pending.name, ...result });
  imp.decisions = {};
  return { message: '' };
}

/** Form "imprule": remember that bank lines containing some text always get the same treatment. */
export function submitImportRule(form, ctx) {
  const match = form.get('match');
  const action = form.get('action');
  if (!match) return { error: 'Vul de tekst in waar de bankregel op moet lijken.' };
  if (!IMPORT_RULE_ACTIONS.includes(action)) return { error: 'Kies wat er met deze regels moet gebeuren.' };
  if (ctx.data.importRules.some((r) => r.match.toLowerCase() === match.toLowerCase())) return { error: 'Voor deze tekst bestaat al een regel.' };
  ctx.data.importRules.push({ id: newId(), match, action, cat: form.get('cat') || 'Overig', party: form.get('party') });
  state.importer = state.importer ? { ...state.importer, decisions: {} } : null;
  return { message: 'Regel toegevoegd' };
}
