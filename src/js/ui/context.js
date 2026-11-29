import { nowMs, today } from '../core/clock.js';
import { yearOf } from '../core/dates.js';
import { calcYear } from '../domain/ledger.js';
import { allModules, extraCostsOf } from '../modules/registry.js';
import { store } from '../store/instance.js';
import { state } from './state.js';

/**
 * Everything a view needs for one render: the data, interface state, the selected year and its
 * figures. Modules receive the same object, so they never reach for globals.
 */
export function buildContext() {
  const { data } = store;
  const kor = data.company.kor;
  const dates = [...data.entries.map((e) => e.date), ...allModules().flatMap((m) => m.dates?.(data) ?? [])];
  const years = new Set([yearOf(today()), state.year, ...dates.map(yearOf)]);
  return {
    data,
    state,
    kor,
    year: state.year,
    years: [...years].sort((a, b) => b - a),
    today: today(),
    nowMs: nowMs(),
    calc: calcYear(data, state.year, { kor, extraCosts: (entry) => extraCostsOf(data, entry) }),
  };
}
