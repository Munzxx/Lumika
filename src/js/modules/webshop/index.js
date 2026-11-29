// Module "Webshop": customer region and transaction fees on sales, turnover per region on the overview.

import { esc } from '../../core/escape.js';
import { formatMoney, sumOf } from '../../core/money.js';
import { saleAmounts } from '../../domain/vat.js';

export const REGIONS = { NL: 'Nederland', EU: 'Andere EU-landen', WORLD: 'Buiten de EU' };

export const webshop = {
  id: 'webshop',
  label: 'Webshop',
  description: 'Klant per regio en transactiekosten bij verkopen, met omzet per regio op het overzicht.',
  categories: ['Verpakking en verzending', 'Inkoop voorraad', 'Advertenties'],

  defaultData: () => ({}),
  validateData: () => ({}),

  fields: {
    inc: [
      { key: 'region', label: 'Klant in', type: 'select', def: 'NL', options: () => Object.entries(REGIONS) },
      { key: 'fee', label: 'Transactiekosten (€)', type: 'money' },
    ],
  },

  /** Transaction fees count as costs of the sale. */
  extraCosts: (entry) => (entry.type === 'inc' && typeof entry.x?.fee === 'number' && entry.x.fee > 0 ? [{ cat: 'Transactiekosten', amount: entry.x.fee }] : []),

  widget(ctx) {
    if (ctx.calc.turnover <= 0) return '';
    const totals = Object.fromEntries(Object.keys(REGIONS).map((key) => [key, 0]));
    for (const sale of ctx.calc.inc) {
      const region = sale.x?.region;
      if (region in totals) totals[region] += saleAmounts(sale, ctx.kor).net;
    }
    const sum = sumOf(Object.values(totals), (n) => n);
    const rows = Object.entries(REGIONS)
      .map(([key, label]) => {
        const width = sum > 0 ? Math.max(totals[key] > 0 ? 2 : 0, (totals[key] / sum) * 100) : 0;
        return `<li><span>${esc(label)}</span><span class="mono">${formatMoney(totals[key])}</span><div class="bar"><span style="width:${width}%"></span></div></li>`;
      })
      .join('');
    return `<section class="panel"><h3>Webshop: omzet per regio</h3><ul class="bars">${rows}</ul></section>`;
  },

  /** Short label of a sale's extras, for the sales list. */
  saleNotes(entry) {
    const notes = [];
    if (entry.x?.region && REGIONS[entry.x.region]) notes.push(REGIONS[entry.x.region]);
    if (typeof entry.x?.fee === 'number' && entry.x.fee > 0) notes.push(`kosten ${formatMoney(entry.x.fee)}`);
    return notes;
  },
};
