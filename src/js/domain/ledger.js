// Yearly figures: turnover, costs, profit, btw per quarter. Pure functions of the data.

import { DAY_MS } from '../constants.js';
import { monthIndexOf, quarterOf, yearOf } from '../core/dates.js';
import { sumOf } from '../core/money.js';
import { expenseAmounts, saleAmounts } from './vat.js';

const byDateDesc = (a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : (b.createdAt || 0) - (a.createdAt || 0));
const zeros = (n) => Array.from({ length: n }, () => 0);

/**
 * @param {object} data  stored data
 * @param {number} year  calendar year
 * @param {{kor: boolean, extraCosts?: (entry: object) => {cat: string, amount: number}[]}} options
 *        extraCosts lets a module add costs to a sale (for example webshop transaction fees)
 */
export function calcYear(data, year, { kor, extraCosts = () => [] }) {
  const result = {
    year,
    inc: [],
    exp: [],
    turnover: 0,
    vatOut: 0,
    vatIn: 0,
    costs: 0,
    profit: 0,
    monthlyTurnover: zeros(12),
    monthlyCosts: zeros(12),
    categories: Object.create(null),
    quarters: [0, 1, 2, 3].map(() => ({ o21: 0, v21: 0, o9: 0, v9: 0, o0: 0, vin: 0 })),
  };

  const addCost = (month, category, amount) => {
    result.costs += amount;
    result.monthlyCosts[month] += amount;
    result.categories[category] = (result.categories[category] || 0) + amount;
  };

  for (const entry of data.entries) {
    if (yearOf(entry.date) !== year) continue;
    const month = monthIndexOf(entry.date);
    const quarter = result.quarters[quarterOf(entry.date)];

    if (entry.type === 'inc') {
      result.inc.push(entry);
      const a = saleAmounts(entry, kor);
      result.turnover += a.net;
      result.vatOut += a.vat;
      result.monthlyTurnover[month] += a.net;
      if (a.rate === 21) {
        quarter.o21 += a.net;
        quarter.v21 += a.vat;
      } else if (a.rate === 9) {
        quarter.o9 += a.net;
        quarter.v9 += a.vat;
      } else {
        quarter.o0 += a.net;
      }
      for (const cost of extraCosts(entry)) addCost(month, cost.cat, cost.amount);
    } else if (entry.type === 'exp') {
      result.exp.push(entry);
      const a = expenseAmounts(entry, kor);
      result.vatIn += a.vatDeductible;
      quarter.vin += a.vatDeductible;
      addCost(month, entry.cat || 'Overig', a.cost);
    }
  }

  result.inc.sort(byDateDesc);
  result.exp.sort(byDateDesc);
  result.profit = result.turnover - result.costs;
  return result;
}

/** Btw payable for one quarter row (output btw at both rates minus input btw). */
export const quarterPayable = (q) => q.v21 + q.v9 - q.vin;

export const openInvoices = (data) => data.entries.filter((e) => e.type === 'inc' && e.status !== 'paid');
export const isOverdue = (entry, today) => entry.status !== 'paid' && entry.due !== '' && entry.due < today;

/** Gross amount of a list of sales. */
export const grossOf = (sales, kor) => sumOf(sales, (e) => saleAmounts(e, kor).gross);

/** Whole days between a timestamp and now, or null when never. */
export function daysSince(timestamp, nowMs) {
  if (!timestamp) return null;
  return Math.floor((nowMs - timestamp) / DAY_MS);
}
