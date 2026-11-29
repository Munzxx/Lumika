// Shared test helpers. Importing modules/index.js first registers the sector modules.
import '../../src/js/modules/index.js';
import { defaultData } from '../../src/js/store/schema.js';

let counter = 0;
export const id = () => `t${(counter += 1)}`;

export function sale(overrides = {}) {
  return {
    id: id(),
    type: 'inc',
    date: '2026-03-10',
    party: 'Klant',
    desc: 'Werk',
    amount: 100_00,
    vatRate: 21,
    number: '',
    status: 'open',
    paidDate: '',
    due: '2026-03-24',
    createdAt: 1,
    x: {},
    ...overrides,
  };
}

export function expense(overrides = {}) {
  return {
    id: id(),
    type: 'exp',
    date: '2026-03-10',
    party: 'Leverancier',
    desc: 'Kosten',
    amount: 121_00,
    vatRate: 21,
    cat: 'Overig',
    bizPct: 100,
    receipt: true,
    createdAt: 1,
    x: {},
    ...overrides,
  };
}

export function dataWith(patch = {}) {
  const data = defaultData();
  data.setup = true;
  return Object.assign(data, patch);
}

/** A form stand-in with the same get/has interface as readForm(). */
export function fakeForm(values) {
  return { get: (name) => String(values[name] ?? ''), has: (name) => name in values };
}
