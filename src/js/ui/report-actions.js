// Click actions of the report pages: the kind of period, the period shown on a phone, collapsed groups,
// CSV export and printing.

import { buildCsv, csvMoney, csvText } from '../domain/csv.js';
import { reportRows } from '../domain/reports.js';
import { saveFile } from './files.js';
import { buildContext } from './context.js';
import { render } from './render.js';
import { toast } from './toast.js';
import { state } from './state.js';
import { balansModel, resultaatModel } from './views/reports.js';

async function exportReport() {
  const ctx = buildContext();
  const model = state.route === 'balans' ? balansModel(ctx) : resultaatModel(ctx);
  const rows = reportRows(model.title, model.periods, model.rows, model.withTotal, { text: csvText, money: csvMoney });
  const kind = state.report.kind;
  const result = await saveFile(`lumika-${model.file}-${ctx.year}-${kind}.csv`, buildCsv(rows), 'text/csv');
  if (result === 'saved') toast('CSV bewaard');
  else if (result === 'failed') toast('Exporteren is niet gelukt');
}

export const REPORT_ACTIONS = {
  'rep-kind': (kind) => {
    state.report.kind = kind;
    state.report.sel = -1;
    render();
  },
  'rep-sel': (index) => {
    state.report.sel = Number(index);
    render();
  },
  'rep-compare': () => {
    state.report.compare = !state.report.compare;
    render();
  },
  'rep-toggle': (group) => {
    const { closed } = state.report;
    if (closed.has(group)) closed.delete(group);
    else closed.add(group);
    render();
  },
  'rep-csv': () => exportReport(),
  'rep-print': () => globalThis.print(),
};
