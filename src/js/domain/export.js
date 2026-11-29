// CSV export of one year: sales, expenses, then the rows each enabled module adds.

import { buildCsv, csvMoney, csvText, CSV_HEADER } from './csv.js';
import { expenseAmounts, saleAmounts } from './vat.js';
import { enabledModules } from '../modules/registry.js';

export function buildYearCsv(ctx) {
  const { calc, kor } = ctx;
  const rows = [CSV_HEADER];
  for (const e of calc.inc.slice().reverse()) {
    const a = saleAmounts(e, kor);
    rows.push([csvText('Verkoop'), e.date, csvText(e.party), csvText(e.desc), csvText(e.number), csvMoney(a.net), csvMoney(a.vat), csvMoney(a.gross), '', '', '', e.status === 'paid' ? 'betaald' : 'open', '', '', '']);
  }
  for (const e of calc.exp.slice().reverse()) {
    const a = expenseAmounts(e, kor);
    rows.push([csvText('Uitgave'), e.date, csvText(e.party), csvText(e.desc), '', csvMoney(a.net), csvMoney(a.vatTotal), csvMoney(a.gross), String(a.pct), csvMoney(a.cost), csvText(e.cat), '', e.receipt ? 'ja' : 'nee', '', '']);
  }
  for (const e of ctx.data.entries.filter((x) => x.type === 'prv' && x.date.slice(0, 4) === String(calc.year)).sort((a, b) => (a.date < b.date ? -1 : 1))) {
    const label = e.dir === 'in' ? (e.natura ? 'Privé storting (in natura)' : 'Privé storting') : 'Privé opname';
    rows.push([csvText(label), e.date, '', csvText(e.desc), '', '', '', csvMoney(e.amount), '', '', '', 'buiten winst en btw', '', '', '']);
  }
  for (const mod of enabledModules(ctx.data)) rows.push(...(mod.csvRows?.(ctx) ?? []));
  return buildCsv(rows);
}
