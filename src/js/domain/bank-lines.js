// Bank lines and what they are linked to. The bank never creates revenue: an incoming line can only be
// linked to sales that already exist (they come from Shopify orders or are booked by hand). A line
// going out is linked to one expense, or explained as "overig" or private.
//
// All functions work on `data` directly and return {ok: true, ...} or {error}. Nothing here draws anything.

import { BANK_MATCH_DAYS, MAX_TEXT } from '../constants.js';
import { nowMs } from '../core/clock.js';
import { monthIndexOf, parseIso, yearOf } from '../core/dates.js';
import { newId } from '../core/ids.js';
import { formatMoney } from '../core/money.js';
import { daysBetween } from './import/dates.js';
import { linkReceipt } from './receipts.js';
import { saleAmounts } from './vat.js';

const cut = (text, max) => String(text ?? '').slice(0, max);

export const findLine = (data, id) => data.bankLines.find((l) => l.id === id);

/** Ids of all bookings that some bank line is linked to. */
export const linkedEntryIds = (data) => new Set(data.bankLines.flatMap((l) => l.entryIds));

export const lineOf = (data, entryId) => data.bankLines.find((l) => l.entryIds.includes(entryId));

/** Expenses that no bank line points at yet, newest first. */
export function unlinkedExpenses(data) {
  const taken = linkedEntryIds(data);
  return data.entries.filter((e) => e.type === 'exp' && !taken.has(e.id)).sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
}

/** Sales that no bank line points at yet, newest first. */
export function unlinkedSales(data) {
  const taken = linkedEntryIds(data);
  return data.entries.filter((e) => e.type === 'inc' && !taken.has(e.id)).sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
}

/** Free expenses with exactly the amount of this payment and a date at most `days` away, closest first. */
export function suggestExpensesFor(data, line, days = BANK_MATCH_DAYS) {
  if (line.amount >= 0) return [];
  return unlinkedExpenses(data)
    .filter((e) => e.amount === -line.amount && Math.abs(daysBetween(e.date, line.date)) <= days)
    .sort((a, b) => Math.abs(daysBetween(a.date, line.date)) - Math.abs(daysBetween(b.date, line.date)));
}

/** Gross amount (with vat) of a sale, which is what the customer pays. */
export const saleGross = (data, sale) => saleAmounts(sale, data.company.kor).gross;

/** Bank amount minus the total of the linked sales; zero when they agree. Only for a line linked to sales. */
export function salesDifference(data, line) {
  if (line.status !== 'linked' || line.amount < 0) return 0;
  const total = line.entryIds.reduce((sum, id) => {
    const sale = data.entries.find((e) => e.id === id);
    return sale ? sum + saleGross(data, sale) : sum;
  }, 0);
  return line.amount - total;
}

/** Bank amount (as a cost) minus the expense it is linked to; zero when they agree. */
export function expenseDifference(data, line) {
  if (line.status !== 'linked' || line.amount >= 0) return 0;
  const expense = data.entries.find((e) => e.id === line.entryIds[0]);
  return expense ? -line.amount - expense.amount : 0;
}

function reset(data, line) {
  // A btw payment made for this line goes with it.
  for (let i = data.vatPayments.length - 1; i >= 0; i--) {
    if (data.vatPayments[i].lineId === line.id) data.vatPayments.splice(i, 1);
  }
  // A private booking made for this line goes with it; a linked expense or sale is a real booking and stays.
  if (line.status === 'private') {
    const index = data.entries.findIndex((e) => e.id === line.entryIds[0] && e.type === 'prv');
    if (index >= 0) data.entries.splice(index, 1);
  }
  line.status = 'open';
  line.entryIds = [];
  line.note = '';
}

/** Back to "Niet gekoppeld". */
export function unlinkLine(data, lineId) {
  const line = findLine(data, lineId);
  if (!line) return { error: 'Deze bankregel bestaat niet meer.' };
  reset(data, line);
  return { ok: true };
}

export function linkExpense(data, lineId, entryId) {
  const line = findLine(data, lineId);
  const entry = data.entries.find((e) => e.id === entryId && e.type === 'exp');
  if (!line) return { error: 'Deze bankregel bestaat niet meer.' };
  if (!entry) return { error: 'Deze uitgave bestaat niet meer.' };
  if (line.amount >= 0) return { error: 'Een bijschrijving kun je niet aan een uitgave koppelen.' };
  if (lineOf(data, entry.id) && lineOf(data, entry.id) !== line) return { error: 'Deze uitgave is al aan een andere bankregel gekoppeld.' };
  reset(data, line);
  line.status = 'linked';
  line.entryIds = [entry.id];
  // The payment is the proof: an expense that was still to be paid is paid on the day of the bank line.
  if (entry.status === 'open') {
    delete entry.status;
    entry.paidDate = line.date;
  }
  return { ok: true };
}

/**
 * Books a new expense for a payment. The bank amount is what counts: the expense gets exactly that amount.
 * @param {{party?: string, desc?: string, cat?: string, vatRate?: number, receipt?: string}} fields
 */
export function bookExpenseFor(data, lineId, fields = {}) {
  const line = findLine(data, lineId);
  if (!line) return { error: 'Deze bankregel bestaat niet meer.' };
  if (line.amount >= 0) return { error: 'Een bijschrijving kan niet als uitgave worden geboekt.' };
  reset(data, line);
  const entry = {
    id: newId(),
    type: 'exp',
    date: line.date,
    party: cut(fields.party || line.name || 'Onbekend', MAX_TEXT.party),
    desc: cut(fields.desc ?? line.desc, MAX_TEXT.description),
    amount: -line.amount,
    vatRate: data.company.kor ? 0 : fields.vatRate ?? 21,
    cat: cut(fields.cat || 'Overig', MAX_TEXT.category),
    bizPct: 100,
    receipt: false,
    createdAt: nowMs(),
    x: {},
    src: cut(`${line.key}:exp`, MAX_TEXT.source),
  };
  data.entries.push(entry);
  line.status = 'linked';
  line.entryIds = [entry.id];
  if (fields.receipt) linkReceipt(data, fields.receipt, entry.id);
  return { ok: true, entry };
}

/** Links money coming in to one or more sales. The difference with the bank amount stays visible; a sale that was open becomes paid. */
export function linkSales(data, lineId, saleIds) {
  const line = findLine(data, lineId);
  if (!line) return { error: 'Deze bankregel bestaat niet meer.' };
  if (line.amount < 0) return { error: 'Een betaling kun je niet aan verkopen koppelen.' };
  const ids = [...new Set(saleIds)];
  if (!ids.length) return { error: 'Kies minstens één verkoop.' };
  const sales = ids.map((id) => data.entries.find((e) => e.id === id && e.type === 'inc'));
  if (sales.includes(undefined)) return { error: 'Een gekozen verkoop bestaat niet meer.' };
  for (const sale of sales) {
    const other = lineOf(data, sale.id);
    if (other && other !== line) return { error: 'Een gekozen verkoop is al aan een andere bankregel gekoppeld.' };
  }
  reset(data, line);
  line.status = 'linked';
  line.entryIds = ids;
  for (const sale of sales) {
    if (sale.status !== 'paid') {
      sale.status = 'paid';
      sale.paidDate = line.date;
    }
  }
  return { ok: true };
}

/** "Overig": explained without a booking, with a short reason. */
export function markOther(data, lineId, note) {
  const line = findLine(data, lineId);
  if (!line) return { error: 'Deze bankregel bestaat niet meer.' };
  const reason = cut(String(note ?? '').trim(), MAX_TEXT.source);
  if (!reason) return { error: 'Schrijf kort op waarom dit geen boeking nodig heeft.' };
  reset(data, line);
  line.status = 'other';
  line.note = reason;
  return { ok: true };
}

/**
 * A payment to (money out) or refund from (money in) the tax office. It is kept as a btw payment for the balance
 * sheet and the line is explained as "other", so it needs no expense or sale.
 */
export function markVat(data, lineId) {
  const line = findLine(data, lineId);
  if (!line) return { error: 'Deze bankregel bestaat niet meer.' };
  if (line.amount === 0) return { error: 'Een regel zonder bedrag kan geen btw-betaling zijn.' };
  reset(data, line);
  const refund = line.amount > 0;
  data.vatPayments.push({
    id: newId(),
    date: line.date,
    amount: -line.amount,
    note: cut(refund ? 'Btw-teruggave' : 'Btw-betaling', MAX_TEXT.note),
    lineId: line.id,
  });
  line.status = 'other';
  line.note = refund ? 'Btw-teruggave' : 'Btw-betaling';
  return { ok: true };
}

/** True when the line was explained as a btw payment. */
export const vatPaymentOf = (data, line) => data.vatPayments.find((p) => p.lineId === line.id);

/** Called when a btw payment is deleted: the bank line it was made for is open again. */
export function releaseVatLine(data, payment) {
  const line = payment?.lineId ? findLine(data, payment.lineId) : null;
  if (line && line.status === 'other') {
    line.status = 'open';
    line.note = '';
  }
}

/** A private movement: money put into (in) or taken out of (out) the business by the owner. */
export function markPrivate(data, lineId, note = '') {
  const line = findLine(data, lineId);
  if (!line) return { error: 'Deze bankregel bestaat niet meer.' };
  if (line.amount === 0) return { error: 'Een regel zonder bedrag kan niet privé worden gezet.' };
  reset(data, line);
  const entry = {
    id: newId(),
    type: 'prv',
    date: line.date,
    party: '',
    desc: cut(`Privé: ${[line.name, line.desc].filter(Boolean).join(' · ')}`, MAX_TEXT.description),
    amount: Math.abs(line.amount),
    dir: line.amount < 0 ? 'out' : 'in',
    natura: false,
    createdAt: nowMs(),
    x: {},
    src: cut(`${line.key}:prv`, MAX_TEXT.source),
  };
  data.entries.push(entry);
  line.status = 'private';
  line.entryIds = [entry.id];
  line.note = cut(note, MAX_TEXT.source);
  return { ok: true };
}

/** Called when a booking is deleted: the bank line it belonged to loses it (and is open again once it has none). */
export function releaseBankLines(data, entryId) {
  for (const line of data.bankLines) {
    if (!line.entryIds.includes(entryId)) continue;
    line.entryIds = line.entryIds.filter((id) => id !== entryId);
    if (!line.entryIds.length) {
      line.status = 'open';
      line.note = '';
    }
  }
}

// ---------------------------------------------------------------------------------------------
// Filtering the list

/** First and last day of a named period, relative to today. Null means no limit. */
export function periodRange(key, today) {
  const { year } = parseIso(today);
  const quarter = Math.floor(monthIndexOf(today) / 3);
  const quarterRange = (y, q) => {
    const firstMonth = q * 3 + 1;
    const lastMonth = firstMonth + 2;
    const pad = (n) => String(n).padStart(2, '0');
    const lastDay = new Date(Date.UTC(y, lastMonth, 0)).getUTCDate();
    return [`${y}-${pad(firstMonth)}-01`, `${y}-${pad(lastMonth)}-${pad(lastDay)}`];
  };
  if (key === 'year') return [`${year}-01-01`, `${year}-12-31`];
  if (key === 'lastyear') return [`${year - 1}-01-01`, `${year - 1}-12-31`];
  if (key === 'quarter') return quarterRange(year, quarter);
  if (key === 'lastquarter') return quarter === 0 ? quarterRange(year - 1, 3) : quarterRange(year, quarter - 1);
  return [null, null];
}

export const STATUS_FILTERS = [
  ['all', 'Alle'],
  ['open', 'Niet gekoppeld'],
  ['linked', 'Gekoppeld'],
  ['other', 'Overig'],
  ['private', 'Privé'],
];

/**
 * @param {object} data
 * @param {{q?: string, from?: string, to?: string, status?: string, min?: number, max?: number}} filter
 *   min and max are absolute amounts in cents; text matches name, description, note and the amount
 */
export function filterBankLines(data, filter) {
  const q = String(filter.q ?? '').trim().toLowerCase();
  return data.bankLines
    .filter((line) => {
      if (filter.status && filter.status !== 'all' && line.status !== filter.status) return false;
      if (filter.from && line.date < filter.from) return false;
      if (filter.to && line.date > filter.to) return false;
      const size = Math.abs(line.amount);
      if (Number.isFinite(filter.min) && size < filter.min) return false;
      if (Number.isFinite(filter.max) && size > filter.max) return false;
      if (q) {
        const text = `${line.name} ${line.desc} ${line.note} ${formatMoney(line.amount)}`.toLowerCase();
        if (!text.includes(q)) return false;
      }
      return true;
    })
    .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : a.id < b.id ? 1 : -1));
}

export const countByStatus = (data) => {
  const counts = { all: data.bankLines.length, open: 0, linked: 0, other: 0, private: 0 };
  for (const line of data.bankLines) counts[line.status] += 1;
  return counts;
};

/** Years in which there are bank lines, newest first (for the period selector). */
export const bankYears = (data) => [...new Set(data.bankLines.map((l) => yearOf(l.date)))].sort((a, b) => b - a);
