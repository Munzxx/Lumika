import { BASE_CATEGORIES, RECURRING_LABELS } from '../../constants.js';
import { formatDate } from '../../core/dates.js';
import { esc } from '../../core/escape.js';
import { formatMoney } from '../../core/money.js';
import { fillTokens, sequenceDate } from '../../domain/recurring.js';
import { saleAmounts } from '../../domain/vat.js';
import { categoriesFor, getModule } from '../../modules/registry.js';
import { acts, dateField, emptyRow, findEdit, formActions, head, moneyField, opt, selectField, textField, vatOptions } from '../components/html.js';
import { extraHtml } from '../components/extras.js';

export function viewRecurring(ctx) {
  const { kor, data } = ctx;
  const edit = findEdit(ctx, data.recurring);
  const v = edit && !edit.module
    ? edit
    : { kind: 'exp', party: '', desc: '', amount: undefined, vatRate: 21, cat: 'Software en abonnementen', bizPct: 100, every: 'month', start: ctx.today, end: '', x: {} };
  const categories = categoriesFor(data, BASE_CATEGORIES);
  if (!categories.includes(v.cat)) categories.push(v.cat);

  const form = `<form class="form" data-form="rec" novalidate>
    ${selectField('Soort', 'kind', opt([['exp', 'Uitgave'], ['inc', 'Verkoop']], v.kind))}
    ${textField('Relatie', 'party', v.party, { list: 'dl-party' })}
    ${textField('Omschrijving', 'desc', v.desc, { span2: true, placeholder: 'Bijv. Shopify-abonnement {maand} {jaar}' })}
    ${moneyField(`<span data-for="inc">${kor ? 'Bedrag' : 'Bedrag excl. btw'}</span><span data-for="exp">Bedrag incl. btw</span> (€)`, 'amount', v.amount)}
    ${kor ? '' : selectField('Btw', 'vatRate', vatOptions(v.vatRate))}
    <label class="f" data-for="exp"><span>Soort kosten</span><select name="cat">${opt(categories.map((c) => [c, c]), v.cat)}</select></label>
    <label class="f" data-for="exp"><span>Zakelijk (%)</span><input type="number" name="bizPct" min="1" max="100" step="1" value="${v.bizPct}"></label>
    ${selectField('Herhaling', 'every', opt(Object.entries(RECURRING_LABELS), v.every))}
    ${dateField('Eerste boeking op', 'start', v.start)}
    ${dateField('Laatste boeking (optioneel)', 'end', v.end)}
    <div class="xgrp" data-for="inc" style="display:contents">${extraHtml(ctx, 'inc', v.x, 'xi_')}</div>
    <div class="xgrp" data-for="exp" style="display:contents">${extraHtml(ctx, 'exp', v.x, 'xe_')}</div>
    <p class="hint full">Lumika maakt de boekingen zelf aan zodra de datum bereikt is. Gebruik {maand} en {jaar} in de omschrijving. Kies voor een lopend abonnement de eerste maand die je in Lumika wilt boeken.</p>
    ${formActions(ctx, 'Toevoegen')}</form>`;

  const list = data.recurring.slice().sort((a, b) => sequenceDate(a, a.k).localeCompare(sequenceDate(b, b.k)));
  const rows = list.length
    ? list
        .map((r) => {
          const next = sequenceDate(r, r.k);
          const finished = r.end && next > r.end;
          const amount = r.kind === 'inc' ? formatMoney(saleAmounts({ amount: r.amount, vatRate: r.vatRate }, kor).gross) : formatMoney(r.amount);
          const via = r.module ? `<span class="sub">Via module ${esc(getModule(r.module)?.label ?? r.module)}</span>` : '';
          return `<tr><td>${r.kind === 'inc' ? 'Verkoop' : 'Uitgave'}</td><td>${esc(r.party)}<span class="sub">${esc(fillTokens(r.desc, next))}</span>${via}</td><td class="d">${RECURRING_LABELS[r.every]}</td><td class="n">${amount}</td><td class="d">${finished ? 'Afgelopen' : formatDate(next)}</td><td class="act">${r.module ? '' : acts(ctx, r.id)}</td></tr>`;
        })
        .join('')
    : emptyRow(6, 'Nog geen terugkerende boekingen. Voeg bijvoorbeeld je Shopify-abonnement toe.');
  return `${head(ctx, 'Terugkerend', false)}<p class="lead">Vaste kosten en vaste opbrengsten, zoals abonnementen, verzekeringen of huur.</p>${form}
    <div class="tablewrap"><table><thead><tr><th>Soort</th><th>Omschrijving</th><th>Herhaling</th><th class="n">Bedrag</th><th>Volgende</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>`;
}
