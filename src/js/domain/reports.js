// Profit and loss (resultatenrekening) per period and the balance sheet (balans) on a date.
// Pure functions of the data; every amount is whole cents and every total is a sum of the amounts shown.
//
// How the balance is worked out (the app keeps bookings, not a double-entry ledger):
//   - Cash is the opening bank balance plus what the bookings moved after the opening date: paid sales in,
//     paid expenses out (an expense counts as paid on its date unless it is marked as still to pay), private deposits in, private withdrawals out and
//     btw payments out. Platform fees on a sale (module extra costs) are taken as paid on the date of the sale.
//   - Debtors are the sales that are not paid yet on that date, including btw. Creditors are the expenses that
//     are not paid yet on that date (the whole amount including btw).
//   - Btw is the opening btw plus the btw of sales, minus deductible btw, minus payments. Positive = to pay.
//   - Equity at the opening date is what is left after the owned and owed amounts (so the opening balance always
//     balances); after that it grows with the result and the private deposits, and shrinks with withdrawals.
// Fixed assets, other receivables and debts are kept as typed in the opening balance; depreciation and
// repayments are not worked out automatically.

import { expenseAmounts, saleAmounts } from './vat.js';

const inRange = (day, from, to) => day >= from && day <= to;
const pad = (n) => String(n).padStart(2, '0');
const lastDayOf = (year, month) => new Date(Date.UTC(year, month, 0)).getUTCDate();

const MONTHS_SHORT = ['jan', 'feb', 'mrt', 'apr', 'mei', 'jun', 'jul', 'aug', 'sep', 'okt', 'nov', 'dec'];
export const REPORT_KINDS = [['month', 'Maand'], ['quarter', 'Kwartaal'], ['year', 'Jaar']];

/** The periods a report shows: 12 months or 4 quarters of `year`, or the three years up to and including `year`. */
export function periodsOf(year, kind) {
  if (kind === 'quarter') {
    return [0, 1, 2, 3].map((q) => ({
      id: `${year}-Q${q + 1}`,
      label: `Kwartaal ${q + 1}`,
      short: `K${q + 1}`,
      from: `${year}-${pad(q * 3 + 1)}-01`,
      to: `${year}-${pad(q * 3 + 3)}-${pad(lastDayOf(year, q * 3 + 3))}`,
    }));
  }
  if (kind === 'year') {
    return [year - 2, year - 1, year].map((y) => ({ id: String(y), label: String(y), short: String(y), from: `${y}-01-01`, to: `${y}-12-31` }));
  }
  return MONTHS_SHORT.map((name, m) => ({
    id: `${year}-${pad(m + 1)}`,
    label: `${name} ${year}`,
    short: name,
    from: `${year}-${pad(m + 1)}-01`,
    to: `${year}-${pad(m + 1)}-${pad(lastDayOf(year, m + 1))}`,
  }));
}

/** Turnover, costs per category and profit for the days from..to (inclusive). Costs include module extra costs. */
export function profitAndLoss(data, from, to, { kor, extraCosts = () => [] }) {
  const categories = Object.create(null);
  let turnover = 0;
  let costs = 0;
  const addCost = (cat, amount) => {
    costs += amount;
    categories[cat] = (categories[cat] || 0) + amount;
  };
  for (const entry of data.entries) {
    if (!inRange(entry.date, from, to)) continue;
    if (entry.type === 'inc') {
      turnover += saleAmounts(entry, kor).net;
      for (const cost of extraCosts(entry)) addCost(cost.cat, cost.amount);
    } else if (entry.type === 'exp') {
      addCost(entry.cat || 'Overig', expenseAmounts(entry, kor).cost);
    }
  }
  return { from, to, turnover, costs, profit: turnover - costs, categories };
}

/**
 * The profit and loss over several periods: one column per period, one row per cost category (largest first),
 * and a total column over the whole range when `withTotal` is set.
 */
export function profitAndLossReport(data, periods, options, { withTotal = false } = {}) {
  const columns = periods.map((p) => ({ ...p, ...profitAndLoss(data, p.from, p.to, options) }));
  const total = withTotal && periods.length ? profitAndLoss(data, periods[0].from, periods.at(-1).to, options) : null;
  const names = new Set(columns.flatMap((c) => Object.keys(c.categories)));
  const sumOfCategory = (cat) => columns.reduce((sum, c) => sum + (c.categories[cat] || 0), 0);
  const rows = [...names]
    .map((cat) => ({ cat, amounts: columns.map((c) => c.categories[cat] || 0), total: total ? total.categories[cat] || 0 : 0 }))
    .sort((a, b) => sumOfCategory(b.cat) - sumOfCategory(a.cat) || a.cat.localeCompare(b.cat, 'nl'));
  return { columns, total, rows };
}

/** The day a sale counts as paid: its payment date, never before the sale itself. Null while it is open. */
export function paidOn(entry) {
  if (entry.status !== 'paid') return null;
  return entry.paidDate && entry.paidDate > entry.date ? entry.paidDate : entry.date;
}

/** The day an expense counts as paid: its payment date (never before the expense), else its own date. Null while it is still to be paid. */
export function expensePaidOn(entry) {
  if (entry.status === 'open') return null;
  return entry.paidDate && entry.paidDate > entry.date ? entry.paidDate : entry.date;
}

/**
 * The balance sheet on `asOf`. Returns `{ beforeOpening: true }` for a date before the opening balance.
 * `assets.total` always equals `liabilities.total` (a test guards this); a difference with the bank is reported
 * separately by bankControl().
 */
export function balanceAt(data, asOf, { kor, extraCosts = () => [] }) {
  const o = data.opening;
  const start = o.date; // '' = from the first booking
  if (start && asOf < start) return { asOf, beforeOpening: true };
  const afterStart = (day) => start === '' || day > start;
  const inWindow = (day) => afterStart(day) && day <= asOf;
  const openAt = (entry, day) => entry.date <= day && !(paidOn(entry) !== null && paidOn(entry) <= day);

  const sales = data.entries.filter((e) => e.type === 'inc');
  const debtorsAtStart = start === '' ? 0 : sales.filter((e) => openAt(e, start)).reduce((sum, e) => sum + saleAmounts(e, kor).gross, 0);
  const receivables = sales.filter((e) => openAt(e, asOf)).reduce((sum, e) => sum + saleAmounts(e, kor).gross, 0);
  const expenses = data.entries.filter((e) => e.type === 'exp');
  const unpaidAt = (entry, day) => entry.date <= day && !(expensePaidOn(entry) !== null && expensePaidOn(entry) <= day);
  const creditorsAtStart = start === '' ? 0 : expenses.filter((e) => unpaidAt(e, start)).reduce((sum, e) => sum + expenseAmounts(e, kor).gross, 0);
  const payables = expenses.filter((e) => unpaidAt(e, asOf)).reduce((sum, e) => sum + expenseAmounts(e, kor).gross, 0);
  const spent = expenses
    .filter((e) => expensePaidOn(e) !== null && inWindow(expensePaidOn(e)) && e.date <= asOf)
    .reduce((sum, e) => sum + expenseAmounts(e, kor).gross, 0);

  let paidIn = 0;
  let vatOut = 0;
  let net = 0;
  let fees = 0;
  for (const sale of sales) {
    const a = saleAmounts(sale, kor);
    const paid = paidOn(sale);
    if (paid !== null && inWindow(paid) && sale.date <= asOf) paidIn += a.gross;
    if (inWindow(sale.date)) {
      vatOut += a.vat;
      net += a.net;
      for (const cost of extraCosts(sale)) fees += cost.amount;
    }
  }

  let vatIn = 0;
  let costs = 0;
  let privateShare = 0;
  let deposits = 0;
  let drawn = 0;
  for (const entry of data.entries) {
    if (!inWindow(entry.date)) continue;
    if (entry.type === 'exp') {
      const a = expenseAmounts(entry, kor);
      vatIn += a.vatDeductible;
      costs += a.cost;
      privateShare += a.gross - a.businessGross;
    } else if (entry.type === 'prv') {
      if (entry.dir === 'in') deposits += entry.amount;
      else drawn += entry.amount;
    }
  }
  const vatPaid = data.vatPayments.filter((p) => inWindow(p.date)).reduce((sum, p) => sum + p.amount, 0);

  const bank = o.bank + paidIn - spent - fees + deposits - drawn - vatPaid;
  const vat = o.vat + vatOut - vatIn - vatPaid;
  const openingEquity = o.bank + debtorsAtStart + o.fixedAssets + o.otherReceivables - o.vat - o.debts - creditorsAtStart;
  const result = net - costs - fees;
  const equity = { opening: openingEquity, result, deposits, withdrawals: drawn + privateShare };
  equity.total = equity.opening + equity.result + equity.deposits - equity.withdrawals;

  const assets = { bank, receivables, vatReceivable: Math.max(0, -vat), fixedAssets: o.fixedAssets, otherReceivables: o.otherReceivables };
  assets.total = assets.bank + assets.receivables + assets.vatReceivable + assets.fixedAssets + assets.otherReceivables;
  const liabilities = { vatPayable: Math.max(0, vat), payables, debts: o.debts, equity };
  liabilities.total = liabilities.vatPayable + liabilities.payables + liabilities.debts + equity.total;
  return { asOf, beforeOpening: false, assets, liabilities, balanced: assets.total === liabilities.total };
}

/**
 * Compares the cash worked out from the bookings with the bank lines that were imported: the opening bank balance
 * plus every bank line after the opening date. Lines that are not processed yet are the usual cause of a difference.
 * Only meaningful with an opening date and at least one line in the window.
 */
export function bankControl(data, asOf, cash) {
  const o = data.opening;
  if (!o.date || asOf < o.date) return { available: false };
  const lines = data.bankLines.filter((l) => l.date > o.date && l.date <= asOf);
  if (lines.length === 0) return { available: false };
  const fromLines = o.bank + lines.reduce((sum, l) => sum + l.amount, 0);
  const open = lines.filter((l) => l.status === 'open');
  return {
    available: true,
    fromLines,
    difference: cash - fromLines,
    openCount: open.length,
    openSum: open.reduce((sum, l) => sum + l.amount, 0),
  };
}

/**
 * The nesting of report rows. A row with `toggle` names a group; a row with `parent` belongs to the group of that name.
 * `parents` maps a group name to the group above it, `depth(row)` counts the groups above a row (0 = top level).
 */
export function rowDepths(rows) {
  const parents = new Map(rows.filter((r) => r.toggle).map((r) => [r.toggle, r.parent]));
  const depth = (row) => {
    let n = 0;
    for (let name = row.parent; name; name = parents.get(name)) n += 1;
    return n;
  };
  return { parents, depth };
}

/**
 * A report table as CSV rows: a header with the period labels (and "Totaal"), then one row per line.
 * A row is {label, values, total?, parent?}; a missing figure (null) stays empty, and lines that belong to a
 * group are indented. Amounts are decimal text ('1234,56'), the same as the other exports.
 */
export function reportRows(title, periods, rows, withTotal, { text, money }) {
  const header = [text(title), ...periods.map((p) => text(p.label)), ...(withTotal ? [text('Totaal')] : [])];
  const { depth } = rowDepths(rows);
  const body = rows.map((r) => [
    text(`${'  '.repeat(depth(r))}${r.label}`),
    ...r.values.map((v) => (v === null ? '' : money(v))),
    ...(withTotal ? [r.total === undefined || r.total === null ? '' : money(r.total)] : []),
  ]);
  return [header, ...body];
}
