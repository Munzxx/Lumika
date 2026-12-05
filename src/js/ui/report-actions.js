// Click actions of the report pages: the kind of period, the period shown on a phone and collapsed groups.

import { render } from './render.js';
import { state } from './state.js';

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
  'rep-toggle': (group) => {
    const { closed } = state.report;
    if (closed.has(group)) closed.delete(group);
    else closed.add(group);
    render();
  },
};
