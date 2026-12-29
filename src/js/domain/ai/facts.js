// The figures the assistant may use to answer a question. Lumika works them out itself, from the same functions as the
// dashboard and the reports; the model only puts them into words. They are shown to the person under the answer.

import { BASE_CATEGORIES } from '../../constants.js';
import { formatMoney, sumOf } from '../../core/money.js';
import { isOverdue, openInvoices, grossOf, quarterPayable } from '../ledger.js';
import { expenseAmounts } from '../vat.js';

/**
 * @param {{data: object, calc: object, kor: boolean, year: number, today: string}} ctx  the render context (see ui/context.js)
 * @returns {string[]} lines of plain text
 */
export function buildFacts(ctx) {
  const { data, calc, kor, year, today } = ctx;
  const lines = [`Jaar: ${year}. Kleineondernemersregeling (KOR): ${kor ? 'ja, geen btw' : 'nee'}.`];
  lines.push(`Omzet ${year} (zonder btw): ${formatMoney(calc.turnover)}.`);
  lines.push(`Kosten ${year} (zakelijk deel, zonder btw): ${formatMoney(calc.costs)}.`);
  lines.push(`Winst ${year}: ${formatMoney(calc.profit)}.`);
  lines.push(`Aantal verkopen ${year}: ${calc.inc.length}. Aantal uitgaven ${year}: ${calc.exp.length}.`);

  calc.quarters.forEach((q, i) => {
    const turnover = q.o21 + q.o9 + q.o0;
    const vat = kor ? '' : ` Btw te betalen: ${formatMoney(quarterPayable(q))} (af te dragen ${formatMoney(q.v21 + q.v9)}, terug te vragen ${formatMoney(q.vin)}).`;
    lines.push(`Kwartaal ${i + 1}: omzet ${formatMoney(turnover)}.${vat}`);
  });

  const categories = Object.entries(calc.categories)
    .filter(([, amount]) => amount !== 0)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'nl'))
    .slice(0, 12);
  if (categories.length) lines.push(`Kosten per soort ${year}: ${categories.map(([cat, amount]) => `${cat} ${formatMoney(amount)}`).join('; ')}.`);

  const open = openInvoices(data);
  const late = open.filter((e) => isOverdue(e, today));
  lines.push(`Openstaande verkopen (alle jaren): ${open.length}, samen ${formatMoney(grossOf(open, kor))} inclusief btw, waarvan ${late.length} te laat.`);
  const unpaid = data.entries.filter((e) => e.type === 'exp' && e.status === 'open');
  lines.push(`Uitgaven die nog betaald moeten worden (alle jaren): ${unpaid.length}, samen ${formatMoney(sumOf(unpaid, (e) => expenseAmounts(e, kor).gross))}.`);
  const withoutBon = calc.exp.filter((e) => !e.receipt).length;
  lines.push(`Uitgaven ${year} zonder bon of factuur: ${withoutBon}.`);
  const catchAll = data.entries.filter((e) => e.type === 'exp' && (e.cat || BASE_CATEGORIES.at(-1)) === 'Overig').length;
  lines.push(`Uitgaven (alle jaren) met de soort Overig: ${catchAll}.`);
  const openBank = data.bankLines.filter((l) => l.status === 'open').length;
  lines.push(`Bankregels (alle jaren) zonder koppeling: ${openBank}.`);
  return lines;
}

/** The question for the model: the figures first, then what was asked. The answer is free text. */
export function buildQuestionPrompt(question, facts) {
  const system = [
    'Je beantwoordt vragen over de boekhouding van een Nederlandse zzp-ondernemer, in het Nederlands, in hooguit vijf korte zinnen.',
    'Gebruik alleen de cijfers onder "Cijfers" en neem bedragen letterlijk over. Reken niet zelf en verzin niets.',
    'Staat het antwoord er niet in, zeg dan dat je het niet weet en dat de rapporten van Lumika het kunnen laten zien.',
    'Geef geen belasting- of juridisch advies.',
  ].join('\n');
  const user = `Cijfers:\n${facts.join('\n')}\n\nVraag: ${String(question).trim().slice(0, 400)}`;
  return { system, user };
}
