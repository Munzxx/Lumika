// The widgets of the dashboard. Each one has an id, a title, whether it applies to this business
// (`available`) and its HTML (`render`, which may return '' when there is nothing to show).
// Everything shown comes from the data through the same calculations as the rest of the app.

import { KOR_LIMIT_CENTS } from '../../constants.js';
import { formatDate, monthName, parseIso, yearOf } from '../../core/dates.js';
import { esc } from '../../core/escape.js';
import { formatNumber } from '../../core/format.js';
import { formatMoney, formatMoneyWhole, percentOf, sumOf } from '../../core/money.js';
import { saleGross } from '../../domain/bank-lines.js';
import { grossOf, isOverdue, openInvoices, quarterPayable } from '../../domain/ledger.js';
import { balanceAt, profitAndLoss, periodsOf } from '../../domain/reports.js';
import { expenseAmounts } from '../../domain/vat.js';
import { enabledModules, extraCostsOf, isModuleOn } from '../../modules/registry.js';
import { chartSvg } from '../components/chart.js';
import { attentionItems, attentionList } from './attention.js';

const card = (id, title, body, { link = '', wide = false } = {}) =>
  `<section class="panel wgt${wide ? ' wide' : ''}" data-widget="${id}"><div class="panel-head"><h2>${title}</h2>${link}</div>${body}</section>`;
const to = (href, label) => `<a class="link" href="#${href}">${label}</a>`;
const stat = (label, value, note = '') => `<div class="wstat"><span class="lbl">${label}</span><strong>${value}</strong>${note ? `<small>${note}</small>` : ''}</div>`;

/** The month before today, as {year, month (1-12)}. */
function lastMonthOf(today) {
  const { year, month } = parseIso(today);
  return month === 1 ? { year: year - 1, month: 12 } : { year, month: month - 1 };
}

const inMonth = (iso, { year, month }) => yearOf(iso) === year && Number(iso.slice(5, 7)) === month;

function profileGaps(company) {
  const gaps = [];
  if (!company.name) gaps.push('de naam van je bedrijf');
  if (!company.kvk) gaps.push('je KvK-nummer');
  if (!company.btw) gaps.push('je btw-id');
  return gaps;
}

function summaryWidget(ctx) {
  const { calc, data } = ctx;
  const open = openInvoices(data);
  const late = open.filter((e) => isOverdue(e, ctx.today));
  const reserve = data.company.reservePct;
  return `<div class="wide" data-widget="summary"><div class="stats">
    <div class="stat"><span class="lbl">Omzet</span><strong>${formatMoney(calc.turnover)}</strong><small>${calc.inc.length} boekingen, zonder btw</small></div>
    <div class="stat"><span class="lbl">Kosten</span><strong>${formatMoney(calc.costs)}</strong><small>zakelijk deel${ctx.kor ? '' : ', zonder aftrekbare btw'}</small></div>
    <div class="stat"><span class="lbl">Winst</span><strong class="${calc.profit < 0 ? 'neg' : ''}">${formatMoney(calc.profit)}</strong><small>omzet min kosten</small></div>
    <div class="stat"><span class="lbl">Openstaand</span><strong>${formatMoney(grossOf(open, ctx.kor))}</strong><small>${open.length} open${late.length ? `, ${late.length} te laat` : ''}</small></div>
    ${reserve > 0 ? `<div class="stat"><span class="lbl">Opzij zetten</span><strong>${formatMoney(percentOf(Math.max(0, calc.profit), reserve))}</strong><small>${reserve}% van de winst</small></div>` : ''}
  </div></div>`;
}

function quartersWidget(ctx) {
  const { calc } = ctx;
  const quarter = (series, q) => sumOf(series.slice(q * 3, q * 3 + 3), (n) => n);
  const rows = [0, 1, 2, 3].map((q) => ({ q, turnover: quarter(calc.monthlyTurnover, q), costs: quarter(calc.monthlyCosts, q) }));
  const now = calc.year === yearOf(ctx.today) ? Math.floor((Number(ctx.today.slice(5, 7)) - 1) / 3) : -1;
  const body = rows.map((r) => `<tr${r.q === now ? ' class="now"' : ''}><td>Q${r.q + 1}</td><td class="n">${formatMoney(r.turnover)}</td><td class="n">${formatMoney(r.costs)}</td><td class="n${r.turnover - r.costs < 0 ? ' neg' : ''}">${formatMoney(r.turnover - r.costs)}</td></tr>`).join('');
  return card('quarters', `Omzet en onkosten per kwartaal ${calc.year}`, `<div class="tablewrap"><table><thead><tr><th>Kwartaal</th><th class="n">Omzet</th><th class="n">Kosten</th><th class="n">Resultaat</th></tr></thead><tbody>${body}</tbody><tfoot><tr><td>Totaal</td><td class="n">${formatMoney(calc.turnover)}</td><td class="n">${formatMoney(calc.costs)}</td><td class="n${calc.profit < 0 ? ' neg' : ''}">${formatMoney(calc.profit)}</td></tr></tfoot></table></div>`, { wide: true });
}

function costsWidget(ctx) {
  const { data, kor, today } = ctx;
  const last = lastMonthOf(today);
  const list = data.entries.filter((e) => e.type === 'exp' && inMonth(e.date, last));
  const total = sumOf(list, (e) => expenseAmounts(e, kor).cost);
  const perCategory = new Map();
  for (const e of list) perCategory.set(e.cat || 'Overig', (perCategory.get(e.cat || 'Overig') ?? 0) + expenseAmounts(e, kor).cost);
  const top = [...perCategory].sort((a, b) => b[1] - a[1]).slice(0, 4);
  const rows = top.length ? `<ul class="bars">${top.map(([cat, cents]) => `<li><span>${esc(cat)}</span><span class="mono">${formatMoney(cents)}</span><div class="bar"><span style="width:${total > 0 ? Math.max(2, (cents / total) * 100) : 0}%"></span></div></li>`).join('')}</ul>` : '<p class="hint">Geen kosten in deze maand.</p>';
  return card('costs', 'Kosten overzicht', `${stat(`${monthName(last.month - 1)} ${last.year}`, formatMoney(total), `${list.length} ${list.length === 1 ? 'uitgave' : 'uitgaven'}, zakelijk deel`)}${rows}`, { link: to('uitgaven', 'Alle kosten') });
}

function salesWidget(ctx) {
  const { calc, today } = ctx;
  const thisMonth = parseIso(today);
  const monthTotal = sumOf(calc.inc.filter((e) => inMonth(e.date, thisMonth)), (e) => e.amount);
  const avg = calc.inc.length ? Math.round(calc.turnover / calc.inc.length) : 0;
  return card('sales', 'Verkopen overzicht', `<div class="wstats">${stat(`Omzet ${calc.year}`, formatMoney(calc.turnover), 'zonder btw')}${stat('Aantal verkopen', formatNumber(calc.inc.length), avg ? `gemiddeld ${formatMoney(avg)}` : '')}${calc.year === thisMonth.year ? stat('Deze maand', formatMoney(monthTotal)) : ''}</div>`, { link: to('verkoop', 'Alle verkopen') });
}

function unpaidWidget(ctx) {
  const { data, kor, today } = ctx;
  const open = openInvoices(data);
  const late = open.filter((e) => isOverdue(e, today));
  return card('unpaid', 'Nog niet betaald', `<div class="wstats">${stat('Inkomend', formatMoney(grossOf(open, kor)), `${open.length} open${late.length ? `, ${late.length} te laat (${formatMoney(grossOf(late, kor))})` : ''}`)}</div><p class="hint">Uitgaand: Lumika houdt geen openstaande inkoopfacturen bij. Een uitgave telt vanaf de datum waarop je hem boekt.</p>`, { link: to('verkoop', 'Naar verkopen') });
}

function bankWidget(ctx) {
  const { data } = ctx;
  const open = data.bankLines.filter((l) => l.status === 'open');
  const openReceipts = data.receipts.filter((r) => !r.entryId).length;
  const noReceipt = data.entries.filter((e) => e.type === 'exp' && !e.receipt && yearOf(e.date) === ctx.year).length;
  const money = sumOf(open, (l) => Math.abs(l.amount));
  const rows = [
    stat('Banktransacties', String(open.length), open.length ? `nog te koppelen, ${formatMoney(money)} in totaal` : data.bankLines.length ? 'alles gekoppeld' : 'nog niets geïmporteerd'),
    stat('Bonnen', String(openReceipts), openReceipts ? 'nog niet gekoppeld' : 'alles gekoppeld'),
    stat('Uitgaven zonder bon', String(noReceipt), `in ${ctx.year}`),
  ].join('');
  return card('bankopen', 'Te koppelen', `<div class="wstats">${rows}</div><div class="btnrow">${to('bank', 'Naar bank')}${to('bonnen', 'Naar bonnen')}</div>`);
}

function paymentsWidget(ctx) {
  const paid = ctx.data.entries
    .filter((e) => e.type === 'inc' && e.status === 'paid')
    .sort((a, b) => ((b.paidDate || b.date) < (a.paidDate || a.date) ? -1 : (b.paidDate || b.date) > (a.paidDate || a.date) ? 1 : 0))
    .slice(0, 5);
  const body = paid.length
    ? `<ul class="plain">${paid.map((e) => `<li><span class="grow"><b>${esc(e.party || 'Verkoop')}</b><span class="sub">${formatDate(e.paidDate || e.date)}${e.desc ? ` · ${esc(e.desc)}` : ''}</span></span><span class="mono">${formatMoney(saleGross(ctx.data, e))}</span></li>`).join('')}</ul>`
    : '<p class="hint">Nog geen betaalde verkopen.</p>';
  return card('payments', 'Vorige betalingen', body, { link: to('verkoop', 'Naar verkopen') });
}

function hoursWidget(ctx) {
  const hours = ctx.data.moduleData.uren?.hours ?? [];
  const { year, month } = parseIso(ctx.today);
  const inYear = hours.filter((h) => yearOf(h.date) === year);
  const inMonthList = inYear.filter((h) => Number(h.date.slice(5, 7)) === month);
  const total = (list) => formatNumber(sumOf(list, (h) => h.hours100) / 100);
  return card('hours', 'Uren overzicht', `<div class="wstats">${stat('Deze maand', `${total(inMonthList)} u`)}${stat(`In ${year}`, `${total(inYear)} u`, `${inYear.length} ${inYear.length === 1 ? 'registratie' : 'registraties'}`)}</div>`, { link: to('uren', 'Naar uren') });
}

function tripsWidget(ctx) {
  const trips = ctx.data.moduleData.transport?.trips ?? [];
  const { year, month } = parseIso(ctx.today);
  const inYear = trips.filter((t) => yearOf(t.date) === year);
  const inMonthList = inYear.filter((t) => Number(t.date.slice(5, 7)) === month);
  const km = (list) => formatNumber(sumOf(list, (t) => t.km100) / 100);
  return card('trips', 'Ritten overzicht', `<div class="wstats">${stat('Deze maand', `${km(inMonthList)} km`, `${inMonthList.length} ${inMonthList.length === 1 ? 'rit' : 'ritten'}`)}${stat(`In ${year}`, `${km(inYear)} km`, `${inYear.length} ${inYear.length === 1 ? 'rit' : 'ritten'}`)}</div>`, { link: to('transport', 'Naar transport') });
}

function korWidget(ctx) {
  const { calc } = ctx;
  const pct = (calc.turnover / KOR_LIMIT_CENTS) * 100;
  const rest = KOR_LIMIT_CENTS - calc.turnover;
  const level = pct >= 90 ? 'bad' : pct >= 75 ? 'warn' : '';
  const state = pct > 100 ? 'Grens overschreden' : pct >= 90 ? 'Bijna bij de grens' : pct >= 75 ? 'Let op' : 'Ruim binnen de grens';
  const note =
    pct > 100
      ? 'Je omzet is boven € 20.000 uitgekomen. Meld je direct af bij de Belastingdienst: ook de levering of dienst waarmee je over de grens gaat valt al niet meer onder de KOR. Controleer wat dit voor jouw situatie betekent.'
      : pct >= 75
        ? 'Je nadert € 20.000. Boven die grens stopt de KOR en reken je btw door.'
        : 'Omzet is je verkoop in dit kalenderjaar zonder btw. Alle omzet van je onderneming telt mee, ook die buiten Lumika. Voor het aanmelden bij de KOR telt ook je omzet van het voorgaande kalenderjaar mee.';
  return `<section class="panel wgt wide" data-widget="tax"><div class="panel-head"><h2>KOR-grens ${calc.year}</h2><span class="pill${level ? ` ${level}` : ''}">${state}</span></div>
    <div class="kor-nums"><div><span class="lbl">Omzet</span><strong>${formatMoney(calc.turnover)}</strong></div><div><span class="lbl">${rest >= 0 ? 'Nog ruimte' : 'Boven de grens'}</span><strong>${formatMoney(Math.abs(rest))}</strong></div><div><span class="lbl">Grens per jaar</span><strong>€ 20.000</strong></div></div>
    <div><div class="meter" role="img" aria-label="Omzet ${formatMoneyWhole(calc.turnover)} van € 20.000"><div class="fill${level ? ` ${level}` : ''}" style="width:${Math.min(100, Math.max(0, pct))}%"></div></div>
    <div class="scale" aria-hidden="true"><span>€0</span><span>€5.000</span><span>€10.000</span><span>€15.000</span><span>€20.000</span></div></div>
    <p class="hint">${note}</p></section>`;
}

function vatWidget(ctx) {
  const { calc } = ctx;
  const currentQuarter = calc.year === yearOf(ctx.today) ? Math.floor((Number(ctx.today.slice(5, 7)) - 1) / 3) : -1;
  const total = { o21: 0, v21: 0, o9: 0, v9: 0, o0: 0, vin: 0 };
  const rows = calc.quarters
    .map((q, i) => {
      for (const key of Object.keys(total)) total[key] += q[key];
      return `<tr${i === currentQuarter ? ' class="now"' : ''}><td>Q${i + 1}${i === currentQuarter ? ' <span class="muted sm">lopend</span>' : ''}</td><td class="n">${formatMoney(q.o21)}</td><td class="n">${formatMoney(q.v21)}</td><td class="n">${formatMoney(q.o9)}</td><td class="n">${formatMoney(q.v9)}</td><td class="n">${formatMoney(q.o0)}</td><td class="n">${formatMoney(q.vin)}</td><td class="n"><b>${formatMoney(quarterPayable(q))}</b></td></tr>`;
    })
    .join('');
  return card('tax', `Btw per kwartaal ${calc.year}`, `<div class="tablewrap"><table><thead><tr><th>Kwartaal</th><th class="n">Omzet 21%</th><th class="n">Btw 21%</th><th class="n">Omzet 9%</th><th class="n">Btw 9%</th><th class="n">Zonder btw</th><th class="n">Voorbelasting</th><th class="n">Te betalen</th></tr></thead><tbody>${rows}</tbody><tfoot><tr><td>Totaal</td><td class="n">${formatMoney(total.o21)}</td><td class="n">${formatMoney(total.v21)}</td><td class="n">${formatMoney(total.o9)}</td><td class="n">${formatMoney(total.v9)}</td><td class="n">${formatMoney(total.o0)}</td><td class="n">${formatMoney(total.vin)}</td><td class="n">${formatMoney(total.v21 + total.v9 - total.vin)}</td></tr></tfoot></table></div>
    <p class="hint">De kwartalen volgen de datum van je boeking. Het btw-moment kan daarvan afwijken. Hoog tarief hoort bij rubriek 1a, laag tarief bij 1b en voorbelasting bij 5b. Omzet zonder btw (vrijgesteld of tegen 0%) vul je niet altijd op dezelfde plek in: lees de toelichting bij de aangifte. Controleer alle cijfers voordat je aangifte doet.</p>`, { wide: true });
}

function chartWidget(ctx) {
  return card('chart', 'Omzet en kosten per maand', `<div class="legend"><span><i style="background:var(--brand)"></i>Omzet</span><span><i style="background:var(--bar2)"></i>Kosten</span></div>${chartSvg(ctx.calc)}`, { wide: true });
}

function categoriesWidget(ctx) {
  const { calc } = ctx;
  const keys = Object.keys(calc.categories).sort((a, b) => calc.categories[b] - calc.categories[a]);
  const top = keys.length ? calc.categories[keys[0]] : 0;
  const body = keys.length
    ? `<ul class="bars">${keys.map((k) => `<li><span>${esc(k)}</span><span class="mono">${formatMoney(calc.categories[k])}</span><div class="bar"><span style="width:${top > 0 ? Math.max(2, (calc.categories[k] / top) * 100) : 0}%"></span></div></li>`).join('')}</ul>`
    : `<p class="hint">Nog geen kosten in ${calc.year}. Boek je eerste uitgave bij Kosten.</p>`;
  return card('categories', 'Kosten per soort', body);
}

/** A compact result tile: the year's result and the running quarter. */
function resultWidget(ctx) {
  const { calc, data } = ctx;
  const options = { kor: ctx.kor, extraCosts: (entry) => extraCostsOf(data, entry) };
  const month = Number(ctx.today.slice(5, 7)) - 1;
  const quarter = calc.year === yearOf(ctx.today) ? periodsOf(calc.year, 'quarter')[Math.floor(month / 3)] : null;
  const quarterResult = quarter ? profitAndLoss(data, quarter.from, quarter.to, options).profit : null;
  const stats = [
    stat(`Resultaat ${calc.year}`, `<span class="${calc.profit < 0 ? 'neg' : ''}">${formatMoney(calc.profit)}</span>`, `omzet ${formatMoney(calc.turnover)}, kosten ${formatMoney(calc.costs)}`),
    quarterResult === null ? '' : stat('Dit kwartaal', `<span class="${quarterResult < 0 ? 'neg' : ''}">${formatMoney(quarterResult)}</span>`),
  ].join('');
  return card('result', 'Resultaat', `<div class="wstats">${stats}</div><div class="btnrow">${to('resultaat', 'Winst en verlies')}</div>`);
}

/**
 * A compact balance tile: cash, what is still to be received and paid, btw and the equity, on today (this year)
 * or on the last day of the year shown. Only with an opening balance; without one there is no balance to show.
 */
function balanceWidget(ctx) {
  const { calc, data } = ctx;
  if (!data.opening.date) return '';
  const options = { kor: ctx.kor, extraCosts: (entry) => extraCostsOf(data, entry) };
  const end = calc.year === yearOf(ctx.today) ? ctx.today : `${calc.year}-12-31`;
  const balance = balanceAt(data, end, options);
  if (balance.beforeOpening) return '';
  const { assets, liabilities } = balance;
  const vat = liabilities.vatPayable > 0
    ? stat('Btw te betalen', formatMoney(liabilities.vatPayable))
    : assets.vatReceivable > 0 ? stat('Btw te vorderen', formatMoney(assets.vatReceivable)) : '';
  const stats = [
    stat('Liquide middelen', `<span class="${assets.bank < 0 ? 'neg' : ''}">${formatMoney(assets.bank)}</span>`, `per ${formatDate(end)}`),
    assets.receivables > 0 ? stat('Nog te ontvangen', formatMoney(assets.receivables), 'openstaande verkopen') : '',
    liabilities.payables > 0 ? stat('Nog te betalen', formatMoney(liabilities.payables), 'uitgaven') : '',
    vat,
    stat('Eigen vermogen', `<span class="${liabilities.equity.total < 0 ? 'neg' : ''}">${formatMoney(liabilities.equity.total)}</span>`),
  ].join('');
  return card('balance', 'Balans', `<div class="wstats">${stats}</div><div class="btnrow">${to('balans', 'Balans')}${to('beginbalans', 'Beginbalans en btw')}</div>`);
}

/**
 * The groups of the dashboard, in order. `open` is whether the group starts open (a person's own choice wins).
 * A widget belongs to the group named in its `group`.
 */
export const GROUPS = [
  { id: 'now', title: 'Nu', open: true },
  { id: 'money', title: 'Geld en belasting', open: true },
  { id: 'bank', title: 'Bank en bonnen', open: true },
  { id: 'details', title: 'Details', open: false },
  { id: 'modules', title: 'Modules', open: true },
];

/** In the order they appear on the page. `render` returns '' for nothing to show. */
export const WIDGETS = [
  {
    id: 'profile',
    group: 'now',
    title: 'Bedrijfsprofiel',
    render: (ctx) => {
      const gaps = profileGaps(ctx.data.company);
      if (!gaps.length) return '';
      return card('profile', 'Bedrijfsprofiel', `<p>Je bedrijfsprofiel is nog niet compleet. Vul ${gaps.join(', ').replace(/, ([^,]*)$/, ' en $1')} in.</p><div class="btnrow"><a class="btn" href="#instellingen">Profiel aanvullen</a></div>`, { wide: true });
    },
  },
  { id: 'summary', group: 'now', title: 'Kerncijfers', render: summaryWidget },
  { id: 'attention', group: 'now', title: 'Aandachtspunten', render: (ctx) => card('attention', 'Aandachtspunten', attentionList(attentionItems(ctx)), { wide: true }) },
  { id: 'result', group: 'now', title: 'Resultaat', render: resultWidget },
  { id: 'balance', group: 'now', title: 'Balans', render: balanceWidget },
  { id: 'tax', group: 'money', title: 'KOR-grens of btw per kwartaal', render: (ctx) => (ctx.kor ? korWidget(ctx) : vatWidget(ctx)) },
  { id: 'quarters', group: 'money', title: 'Omzet en onkosten per kwartaal', render: quartersWidget },
  { id: 'costs', group: 'details', title: 'Kosten overzicht', render: costsWidget },
  { id: 'sales', group: 'details', title: 'Verkopen overzicht', render: salesWidget },
  { id: 'unpaid', group: 'money', title: 'Nog niet betaald', render: unpaidWidget },
  { id: 'bankopen', group: 'bank', title: 'Te koppelen (bank en bonnen)', render: bankWidget },
  { id: 'payments', group: 'bank', title: 'Vorige betalingen', render: paymentsWidget },
  { id: 'hours', group: 'modules', title: 'Uren overzicht', needs: 'uren', render: hoursWidget },
  { id: 'trips', group: 'modules', title: 'Ritten overzicht', needs: 'transport', render: tripsWidget },
  { id: 'chart', group: 'details', title: 'Omzet en kosten per maand', render: chartWidget },
  { id: 'categories', group: 'details', title: 'Kosten per soort', render: categoriesWidget },
];

/** Widgets a module brings itself (webshop and rental overviews). They are listed after the standard ones. */
export function moduleWidgets(data) {
  return enabledModules(data)
    .filter((m) => m.widget)
    .map((m) => ({ id: `mod:${m.id}`, group: 'modules', title: m.label, render: (ctx) => m.widget(ctx) }));
}

/** All widgets that apply to this business, in order. */
export const availableWidgets = (data) => [...WIDGETS.filter((w) => !w.needs || isModuleOn(data, w.needs)), ...moduleWidgets(data)];
