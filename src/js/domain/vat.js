// Btw per document. Every amount is rounded to whole cents per sale or expense, never per total,
// so the figures on screen add up exactly to the totals.

import { percentOf, vatInGross, vatOnNet } from '../core/money.js';

/** Under the KOR no btw is charged or deducted, whatever rate is stored on the entry. */
export const effectiveRate = (entry, kor) => (kor ? 0 : entry.vatRate);

/** Sale: `amount` is the net amount (excluding btw). */
export function saleAmounts(entry, kor) {
  const rate = effectiveRate(entry, kor);
  const net = entry.amount;
  const vat = vatOnNet(net, rate);
  return { rate, net, vat, gross: net + vat };
}

/**
 * Expense: `amount` is the gross amount (including btw).
 * Only the business share (`bizPct`) counts: for the cost and for the deductible btw.
 */
export function expenseAmounts(entry, kor) {
  const rate = effectiveRate(entry, kor);
  const gross = entry.amount;
  const pct = entry.bizPct;
  const vatTotal = vatInGross(gross, rate);
  const businessGross = percentOf(gross, pct);
  const vatDeductible = percentOf(vatTotal, pct);
  return {
    rate,
    gross,
    pct,
    vatTotal,
    net: gross - vatTotal,
    businessGross,
    vatDeductible,
    cost: businessGross - vatDeductible,
  };
}
