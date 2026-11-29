import { formatDate, yearOf } from '../../core/dates.js';
import { esc } from '../../core/escape.js';
import { formatMoney, sumOf } from '../../core/money.js';
import { acts, checkField, dateField, emptyRow, findEdit, formActions, head, moneyField, opt, selectField, textField } from '../components/html.js';

const DIRECTIONS = [['in', 'Storting (geld erin)'], ['out', 'Opname (geld eruit)']];

/** Private deposits and withdrawals of one year. They never count as revenue, costs, profit or vat. */
export function privateTotals(data, year) {
  const list = data.entries.filter((e) => e.type === 'prv' && yearOf(e.date) === year);
  const deposits = sumOf(list.filter((e) => e.dir === 'in'), (e) => e.amount);
  const natura = sumOf(list.filter((e) => e.dir === 'in' && e.natura), (e) => e.amount);
  const withdrawals = sumOf(list.filter((e) => e.dir === 'out'), (e) => e.amount);
  return { list, deposits, natura, withdrawals, balance: deposits - withdrawals };
}

export function viewPrive(ctx) {
  const { data, year } = ctx;
  const edit = findEdit(ctx, data.entries, 'prv');
  const v = edit ?? { date: ctx.today, dir: 'in', amount: undefined, desc: '', natura: false };
  const form = `<form class="form" data-form="prv" novalidate>
    ${dateField('Datum', 'date', v.date)}
    ${selectField('Soort', 'dir', opt(DIRECTIONS, v.dir))}
    ${moneyField('Bedrag (€)', 'amount', v.amount)}
    ${textField('Omschrijving', 'desc', v.desc, { span2: true, placeholder: 'Bijv. Google Ads betaald met privékaart' })}
    ${checkField('Zakelijke kosten die ik privé heb betaald (storting in natura)', 'natura', v.natura, true)}
    ${formActions(ctx, 'Toevoegen')}</form>`;

  const t = privateTotals(data, year);
  const rows = t.list.length
    ? t.list
        .slice()
        .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0))
        .map((e) => `<tr><td class="d">${formatDate(e.date)}</td><td>${esc(e.desc)}${e.natura ? '<span class="sub">In natura: zakelijke kosten privé betaald</span>' : ''}</td><td class="d">${e.dir === 'in' ? 'Storting' : 'Opname'}</td><td class="n">${e.dir === 'in' ? '' : '−'}${formatMoney(e.amount)}</td><td class="act">${acts(ctx, e.id)}</td></tr>`)
        .join('')
    : emptyRow(5, `Nog geen privé-boekingen in ${year}.`);
  return `${head(ctx, 'Privé', true)}<p class="lead">Geld dat je privé in je onderneming stopt of eruit haalt. Dit telt niet mee voor je omzet, kosten, winst of btw; het verklaart alleen waar het geld vandaan kwam.</p>${form}
    <div class="sumline"><span>Stortingen <b>${formatMoney(t.deposits)}</b></span><span>waarvan in natura <b>${formatMoney(t.natura)}</b></span><span>Opnamen <b>${formatMoney(t.withdrawals)}</b></span><span>Saldo <b>${formatMoney(t.balance)}</b></span></div>
    <div class="tablewrap"><table><thead><tr><th>Datum</th><th>Omschrijving</th><th>Soort</th><th class="n">Bedrag</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>
    <p class="hint">Een storting in natura is een zakelijke kost die je met privégeld betaalde, bijvoorbeeld een advertentie. De kost staat bij Uitgaven; hier leg je vast dat je er privé voor betaalde.</p>`;
}
