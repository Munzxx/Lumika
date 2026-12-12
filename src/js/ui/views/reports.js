// The report pages: profit and loss (resultatenrekening), balance sheet (balans) and the page where the opening
// balance and the btw payments are entered. All figures come from domain/reports.js.
// A wide screen shows one column per period; a phone shows one period at a time (see styles/reports.css).

import { formatDate, monthIndexOf, yearOf } from '../../core/dates.js';
import { esc } from '../../core/escape.js';
import { formatMoney, formatPlain } from '../../core/money.js';
import { balanceAt, bankControl, periodsOf, profitAndLossReport, REPORT_KINDS, rowDepths } from '../../domain/reports.js';
import { extraCostsOf } from '../../modules/registry.js';
import { dateField, findEdit, formActions, head, moneyField, opt, selectField, textField, acts, emptyRow } from '../components/html.js';

const chevron = '<svg viewBox="0 0 12 12" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2.5 4.5l3.5 3.5 3.5-3.5"/></svg>';

const optionsOf = (ctx) => ({ kor: ctx.kor, extraCosts: (entry) => extraCostsOf(ctx.data, entry) });

/** The period shown on a phone: the one chosen, else the current one (this year) or the last one. */
function selectedIndex(ctx, periods) {
  const { kind, sel } = ctx.state.report;
  if (sel >= 0 && sel < periods.length) return sel;
  if (kind !== 'year' && ctx.year === yearOf(ctx.today)) {
    const month = monthIndexOf(ctx.today);
    return kind === 'quarter' ? Math.floor(month / 3) : month;
  }
  return periods.length - 1;
}

/** The comparison with last year is offered for month and quarter columns, once there are bookings in last year. */
function canCompare(ctx) {
  if (ctx.state.report.kind === 'year') return false;
  const from = `${ctx.year - 1}-01-01`;
  const to = `${ctx.year - 1}-12-31`;
  return ctx.data.entries.some((e) => e.date >= from && e.date <= to);
}

const comparing = (ctx) => ctx.state.report.compare && canCompare(ctx);

function controls(ctx, periods, picked) {
  const { kind, compare } = ctx.state.report;
  const seg = REPORT_KINDS.map(([id, label]) => `<button type="button" data-act="rep-kind" data-id="${id}" aria-pressed="${kind === id}">${label}</button>`).join('');
  const chips = periods.map((p, i) => `<button type="button" data-act="rep-sel" data-id="${i}" aria-pressed="${i === picked}">${esc(p.short)}</button>`).join('');
  const toggle = canCompare(ctx) ? `<div class="seg" role="group" aria-label="Vergelijking"><button type="button" data-act="rep-compare" aria-pressed="${Boolean(compare)}">Vergelijk met ${ctx.year - 1}</button></div>` : '';
  return `<div class="repbar"><div class="seg" role="group" aria-label="Soort periode">${seg}</div><div class="seg repsel" role="group" aria-label="Periode">${chips}</div>${toggle}</div>`;
}

/**
 * One report table. A row is {label, values, total?, tone?, toggle?, parent?, strong?}: `values` has one cents value
 * (or null for "no figure") per period. A row with `toggle` opens and closes the rows whose `parent` is that name.
 */
function table(ctx, periods, rows, { withTotal, caption }) {
  const closed = ctx.state.report.closed;
  const picked = selectedIndex(ctx, periods);
  const cell = (value, col, cls = '') => {
    if (value === null) return `<td class="n muted" data-c="${col}">–</td>`;
    return `<td class="n${value < 0 ? ' neg' : ''}${cls}" data-c="${col}">${formatPlain(value)}</td>`;
  };
  const depthOf = rowDepths(rows);
  // A row is hidden when any group above it is closed, not only its own parent.
  const hidden = (r) => {
    for (let name = r.parent; name; name = depthOf.parents.get(name)) if (closed.has(name)) return true;
    return false;
  };
  const body = rows
    .filter((r) => !hidden(r))
    .map((r) => {
      const open = r.toggle && !closed.has(r.toggle);
      const label = r.toggle
        ? `<button type="button" class="gtoggle" data-act="rep-toggle" data-id="${esc(r.toggle)}" aria-expanded="${open}"><span class="chev${open ? ' open' : ''}">${chevron}</span>${esc(r.label)}</button>`
        : esc(r.label);
      const cells = r.values.map((v, i) => cell(v, i)).join('') + (withTotal ? cell(r.total ?? null, 't') : '');
      const depth = depthOf.depth(r);
      const cls = [r.tone, depth ? 'sub' : '', depth > 1 ? 'sub2' : '', r.strong ? 'strong' : ''].filter(Boolean).join(' ');
      return `<tr class="${cls}"><th scope="row">${label}</th>${cells}</tr>`;
    })
    .join('');
  const heads = periods.map((p, i) => `<th class="n" data-c="${i}" scope="col" title="${esc(p.label)}">${esc(p.short)}</th>`).join('') + (withTotal ? '<th class="n" data-c="t" scope="col">Totaal</th>' : '');
  return `<div class="tablewrap"><table class="rep" data-sel="${picked}"><caption class="sr">${esc(caption)}</caption><thead><tr><th scope="col">${esc(caption)}</th>${heads}</tr></thead><tbody>${body}</tbody></table></div>`;
}

const exportBar = () => '<div class="btnrow noprint"><button class="btn ghost small" type="button" data-act="rep-csv">Exporteer als CSV</button><button class="btn ghost small" type="button" data-act="rep-print">Afdrukken</button></div>';

const phoneLabel = (periods, picked) => `<p class="repnow">${esc(periods[picked].label)}</p>`;

/** The profit and loss as table rows for the chosen kind of period. */
export function resultaatModel(ctx) {
  const { kind } = ctx.state.report;
  const periods = periodsOf(ctx.year, kind);
  const withTotal = kind !== 'year';
  const report = profitAndLossReport(ctx.data, periods, optionsOf(ctx), { withTotal });
  const sum = (key) => report.columns.map((c) => c[key]);
  const rows = [
    { label: 'Omzet', values: sum('turnover'), total: report.total?.turnover, strong: true },
    { label: 'Kosten', values: sum('costs'), total: report.total?.costs, strong: true, toggle: 'costs' },
    ...report.rows.map((r) => ({ label: r.cat, values: r.amounts, total: r.total, parent: 'costs' })),
    { label: 'Resultaat', values: sum('profit'), total: report.total?.profit, tone: 'net' },
  ];
  if (comparing(ctx)) {
    // The same months or quarters of last year, below the figures of this year.
    const before = profitAndLossReport(ctx.data, periodsOf(ctx.year - 1, kind), optionsOf(ctx), { withTotal });
    const prev = (key) => before.columns.map((c) => c[key]);
    const label = (name) => `${name} ${ctx.year - 1}`;
    rows.push(
      { label: label('Omzet'), values: prev('turnover'), total: before.total?.turnover, tone: 'prev' },
      { label: label('Kosten'), values: prev('costs'), total: before.total?.costs, tone: 'prev' },
      { label: label('Resultaat'), values: prev('profit'), total: before.total?.profit, tone: 'prev' },
    );
  }
  const empty = report.columns.every((c) => c.turnover === 0 && c.costs === 0);
  return { periods, rows, withTotal, empty, title: 'Winst- en verliesrekening', file: 'winst-en-verlies' };
}

export function viewResultaat(ctx) {
  const { periods, rows, withTotal, empty } = resultaatModel(ctx);
  const picked = selectedIndex(ctx, periods);
  return `${head(ctx, 'Winst- en verliesrekening', true)}
    <p class="lead">Wat je verdiende en uitgaf, per periode. Alle bedragen zijn exclusief btw. Bij de kosten telt alleen het zakelijke deel.</p>
    ${controls(ctx, periods, picked)}${phoneLabel(periods, picked)}
    ${empty ? `<p class="hint">Nog geen boekingen in ${ctx.year}. Zodra je verkopen en uitgaven boekt, verschijnen ze hier.</p>` : ''}
    ${table(ctx, periods, rows, { withTotal, caption: 'Resultaat' })}
    ${exportBar()}
    <p class="hint">Het resultaat is omzet min kosten, vóór inkomstenbelasting. Privé-stortingen en -opnamen horen hier niet bij; die vind je terug op de balans.</p>`;
}

/** Rows of the balance sheet for the given balances (null = before the opening balance). */
function balanceRows(balances, previous = null) {
  const pick = (get, list = balances) => list.map((b) => (b && !b.beforeOpening ? get(b) : null));
  const anyNonZero = (values) => values.some((v) => v !== null && v !== 0);
  const optional = (label, values, parent) => (anyNonZero(values) ? [{ label, values, parent }] : []);
  const vatReceivable = pick((b) => b.assets.vatReceivable);
  const fixed = pick((b) => b.assets.fixedAssets);
  const other = pick((b) => b.assets.otherReceivables);
  const vatPayable = pick((b) => b.liabilities.vatPayable);
  const debts = pick((b) => b.liabilities.debts);
  const payables = pick((b) => b.liabilities.payables);
  // Vlottende activa: what turns into cash within a year (bank, open invoices, btw, other receivables).
  // Vaste activa: what stays in the business (kept as entered in the opening balance).
  const current = pick((b) => b.assets.bank + b.assets.receivables + b.assets.vatReceivable + b.assets.otherReceivables);
  const rows = [
    { label: 'Activa', values: pick((b) => b.assets.total), strong: true, toggle: 'assets' },
    ...optional('Vaste activa', fixed, 'assets'),
    { label: 'Vlottende activa', values: current, parent: 'assets', toggle: 'current' },
    { label: 'Liquide middelen', values: pick((b) => b.assets.bank), parent: 'current' },
    { label: 'Debiteuren (openstaande facturen)', values: pick((b) => b.assets.receivables), parent: 'current' },
    ...optional('Te vorderen btw', vatReceivable, 'current'),
    ...optional('Overige vorderingen', other, 'current'),
    { label: 'Passiva', values: pick((b) => b.liabilities.total), strong: true, toggle: 'liab' },
    { label: 'Eigen vermogen', values: pick((b) => b.liabilities.equity.total), parent: 'liab', toggle: 'equity' },
    { label: 'Vermogen bij de start', values: pick((b) => b.liabilities.equity.opening), parent: 'equity' },
    { label: 'Resultaat sinds de start', values: pick((b) => b.liabilities.equity.result), parent: 'equity' },
    { label: 'Privé-stortingen', values: pick((b) => b.liabilities.equity.deposits), parent: 'equity' },
    { label: 'Privé-opnamen', values: pick((b) => -b.liabilities.equity.withdrawals), parent: 'equity' },
    { label: 'Te betalen btw', values: vatPayable, parent: 'liab' },
    ...optional('Crediteuren (uitgaven nog te betalen)', payables, 'liab'),
    ...optional('Leningen en overige schulden', debts, 'liab'),
  ];
  if (previous) {
    // The same period ends of last year: cash and equity, the two figures worth comparing.
    rows.push(
      { label: `Liquide middelen ${previous.year}`, values: pick((b) => b.assets.bank, previous.balances), tone: 'prev' },
      { label: `Eigen vermogen ${previous.year}`, values: pick((b) => b.liabilities.equity.total, previous.balances), tone: 'prev' },
    );
  }
  return rows;
}

function bankControlHtml(ctx, end, balance) {
  if (!balance || balance.beforeOpening) return '';
  const control = bankControl(ctx.data, end, balance.assets.bank);
  if (!ctx.data.opening.date) {
    return '<p class="hint">Vul je beginbalans in om je banksaldo te kunnen controleren met je bankregels.</p>';
  }
  if (!control.available) return '';
  const ok = control.difference === 0;
  const open = control.openCount ? ` ${control.openCount} bankregel${control.openCount === 1 ? '' : 's'} (${formatMoney(control.openSum)}) ${control.openCount === 1 ? 'is' : 'zijn'} nog niet gekoppeld.` : '';
  return `<section class="panel" aria-label="Bankcontrole"><div class="panel-head"><h2>Bankcontrole per ${formatDate(end)}</h2><span class="pill${ok ? '' : ' warn'}">${ok ? 'Klopt' : 'Verschil'}</span></div>
    <div class="sumline"><span>Liquide middelen volgens je boekingen <b>${formatMoney(balance.assets.bank)}</b></span><span>Beginsaldo plus bankregels <b>${formatMoney(control.fromLines)}</b></span><span>Verschil <b>${formatMoney(control.difference)}</b></span></div>
    <p class="hint">${ok ? 'Je boekingen en je geïmporteerde bankregels geven hetzelfde banksaldo.' : `Een verschil komt meestal door bankregels die nog niet gekoppeld zijn, of door boekingen waar geen bankregel bij hoort (contant, PayPal).${open}`}</p></section>`;
}

/** The balance sheet as table rows (one column per period end). */
export function balansModel(ctx) {
  const periods = periodsOf(ctx.year, ctx.state.report.kind);
  const balances = periods.map((p) => balanceAt(ctx.data, p.to, optionsOf(ctx)));
  const previous = comparing(ctx)
    ? { year: ctx.year - 1, balances: periodsOf(ctx.year - 1, ctx.state.report.kind).map((p) => balanceAt(ctx.data, p.to, optionsOf(ctx))) }
    : null;
  return { periods, balances, rows: balanceRows(balances, previous), withTotal: false, title: 'Balans', file: 'balans' };
}

export function viewBalans(ctx) {
  const { periods, balances, rows } = balansModel(ctx);
  const picked = selectedIndex(ctx, periods);
  const o = ctx.data.opening;
  const noStart = !o.date;
  const hasAny = ctx.data.entries.length > 0;
  const notice = noStart
    ? `<div class="banner info" role="status"><span>Je beginbalans is nog niet ingevuld. Lumika rekent dan vanaf je eerste boeking, met nul op de bank en geen schulden. Vul je beginbalans in voor een kloppend beeld.</span><a class="btn ghost" href="#beginbalans">Beginbalans invullen</a></div>`
    : '';
  const first = balances[picked];
  const before = balances.some((b) => b.beforeOpening) ? `<p class="hint">Perioden voor je beginbalans (${formatDate(o.date)}) hebben geen balans en staan als een streepje.</p>` : '';
  return `${head(ctx, 'Balans', true)}
    <p class="lead">Wat je bezit en wat je schuldig bent, aan het einde van elke periode. Bedragen zijn inclusief btw waar btw bij hoort.</p>
    ${notice}${controls(ctx, periods, picked)}${phoneLabel(periods, picked)}
    ${hasAny || !noStart ? table(ctx, periods, rows, { withTotal: false, caption: 'Stand per einde periode' }) : '<p class="hint">Nog geen boekingen. Boek een verkoop of uitgave, of vul eerst je beginbalans in.</p>'}
    ${exportBar()}
    ${before}
    ${bankControlHtml(ctx, periods[picked].to, first)}
    <p class="hint">Activa en passiva zijn altijd gelijk: het eigen vermogen is wat overblijft. Vaste activa en schulden blijven staan zoals je ze in de beginbalans invulde; afschrijvingen en aflossingen rekent Lumika niet uit. Een uitgave telt als betaald op de datum van de uitgave.</p>`;
}

// ---------------------------------------------------------------------------------------------
// Opening balance and btw payments

const VAT_KINDS = [['pay', 'Betaald aan de Belastingdienst'], ['refund', 'Teruggave ontvangen']];

export function viewBeginbalans(ctx) {
  const { data } = ctx;
  const o = data.opening;
  const vatKind = o.vat < 0 ? 'receive' : 'pay';
  const form = `<form class="form" data-form="opening" novalidate>
    ${dateField('Datum van je beginbalans', 'date', o.date)}
    ${moneyField('Banksaldo (€)', 'bank', o.date ? o.bank : undefined)}
    ${moneyField('Vaste activa (€)', 'fixedAssets', o.date ? o.fixedAssets : undefined)}
    ${moneyField('Overige vorderingen (€)', 'otherReceivables', o.date ? o.otherReceivables : undefined)}
    ${selectField('Btw op die datum', 'vatKind', opt([['pay', 'Nog te betalen'], ['receive', 'Nog te vorderen']], vatKind))}
    ${moneyField('Btw-bedrag (€)', 'vat', o.date ? Math.abs(o.vat) : undefined)}
    ${moneyField('Leningen en overige schulden (€)', 'debts', o.date ? o.debts : undefined)}
    <p class="hint span2">Boekingen op of vóór deze datum zitten al in deze bedragen. Lumika telt alleen boekingen ná de datum mee. Openstaande verkoopfacturen van vóór de datum hoef je hier niet in te vullen: die telt Lumika zelf als debiteuren. Weet je iets nog niet? Laat het leeg of op nul; je kunt dit later aanvullen.</p>
    <p class="err" role="alert" hidden></p><div class="actions"><button class="btn" type="submit">Beginbalans opslaan</button></div></form>`;
  const start = o.date ? balanceAt(data, o.date, { kor: ctx.kor }) : null;
  const startLine = start && !start.beforeOpening
    ? `<div class="sumline"><span>Eigen vermogen bij de start <b>${formatMoney(start.liabilities.equity.total)}</b></span><span>Activa <b>${formatMoney(start.assets.total)}</b></span></div>`
    : '';

  const edit = findEdit(ctx, data.vatPayments);
  const v = edit ?? { date: ctx.today, amount: undefined, note: '' };
  const payForm = `<form class="form" data-form="vatpay" novalidate>
    ${dateField('Datum', 'date', v.date)}
    ${selectField('Soort', 'kind', opt(VAT_KINDS, edit && edit.amount < 0 ? 'refund' : 'pay'))}
    ${moneyField('Bedrag (€)', 'amount', edit ? Math.abs(edit.amount) : undefined)}
    ${textField('Omschrijving', 'note', v.note, { span2: true, placeholder: 'Bijv. btw-aangifte Q3' })}
    ${formActions(ctx, 'Toevoegen')}</form>`;
  const rows = data.vatPayments.length
    ? data.vatPayments
        .slice()
        .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0))
        .map((p) => `<tr><td class="d">${formatDate(p.date)}</td><td>${esc(p.note) || (p.amount > 0 ? 'Btw betaald' : 'Btw teruggave')}</td><td class="n${p.amount < 0 ? ' neg' : ''}">${p.amount > 0 ? '' : '+'}${formatMoney(Math.abs(p.amount))}</td><td class="act">${acts(ctx, p.id)}</td></tr>`)
        .join('')
    : emptyRow(4, 'Nog geen btw-betalingen vastgelegd.');
  return `${head(ctx, 'Beginbalans en btw', false)}
    <p class="lead">Voor de balans heeft Lumika twee dingen nodig die niet uit je boekingen komen: waar je bedrijf op een startdatum stond, en wanneer je btw betaalde.</p>
    <section class="panel"><div class="panel-head"><h2>Beginbalans</h2></div>${form}${startLine}</section>
    <section class="panel"><div class="panel-head"><h2>Btw-betalingen</h2></div>
      <p class="hint">Leg hier vast wat je aan de Belastingdienst betaalde (of terugkreeg). Zo daalt het bedrag dat je nog moet betalen op de balans.</p>
      ${payForm}
      <div class="tablewrap"><table><thead><tr><th>Datum</th><th>Omschrijving</th><th class="n">Bedrag</th><th></th></tr></thead><tbody>${rows}</tbody></table></div></section>`;
}
