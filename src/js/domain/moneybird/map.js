// Turns what Moneybird returned into Lumika's own records, without touching the data: a plan of what would be
// added, what is skipped and why. Pure functions of the raw answers and the current data, so they can be tested
// without a network. Nothing is guessed: anything that does not fit Lumika's model is skipped and listed.
//
// Moneybird fields used (https://developer.moneybird.com/api/): sales_invoices, documents/purchase_invoices,
// documents/receipts, contacts, financial_mutations, tax_rates. Every amount is read as an exact decimal text.

import { MAX_CENTS, MAX_TEXT, VAT_RATES } from '../../constants.js';
import { isValidIso } from '../../core/dates.js';
import { vatInGross, vatOnNet } from '../../core/money.js';
import { maskIban } from '../import/bank.js';
import { lineAmount, parseQuantity } from '../invoice.js';

export const SOURCE = { sale: 'moneybird:si:', purchase: 'moneybird:pi:', receipt: 'moneybird:rc:', bank: 'moneybird:fm:' };

const cut = (text, max) => String(text ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const AMSTERDAM_DAY = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Amsterdam', year: 'numeric', month: '2-digit', day: '2-digit' });

/**
 * Whole cents from the decimal text Moneybird uses ("1210.0", "-5.25", also a plain number), or NaN when it is empty,
 * has more than two decimals that are not zero, or is not a number.
 */
export function decimalToCents(value) {
  if (value === null || value === undefined) return Number.NaN;
  const text = typeof value === 'number' ? (Number.isFinite(value) ? String(value) : '') : String(value).trim();
  const match = /^(-?)(\d+)(?:\.(\d+))?$/.exec(text);
  if (!match) return Number.NaN;
  const [, sign, whole, fraction = ''] = match;
  if (/[1-9]/.test(fraction.slice(2))) return Number.NaN;
  const cents = Number(whole) * 100 + Number(fraction.slice(0, 2).padEnd(2, '0'));
  if (!Number.isSafeInteger(cents) || cents > MAX_CENTS) return Number.NaN;
  return (sign === '-' ? -cents : cents) + 0;
}

/** Hundredths of a quantity ("2.5" gives 250), or NaN when it has more than two decimals or is not positive. */
export function quantityToHundredths(value) {
  const text = String(value ?? '').trim();
  const match = /^(\d+)(?:\.(\d+))?$/.exec(text);
  if (!match) return Number.NaN;
  const fraction = match[2] ?? '';
  if (/[1-9]/.test(fraction.slice(2))) return Number.NaN;
  return parseQuantity(`${match[1]}.${fraction.slice(0, 2).padEnd(2, '0')}`);
}

/** The day (ISO) of a Moneybird date or timestamp, in Dutch time, or '' when it is not readable. */
export function dayOf(value) {
  const text = String(value ?? '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return isValidIso(text) ? text : '';
  if (!/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/.test(text)) return '';
  const moment = new Date(/(Z|[+-]\d{2}:?\d{2})$/.test(text) ? text : `${text.replace(' ', 'T')}Z`);
  return Number.isNaN(moment.getTime()) ? '' : AMSTERDAM_DAY.format(moment);
}

/** A person's or a company's name on a Moneybird contact. */
export function contactName(contact) {
  if (!contact) return '';
  return cut(contact.company_name || [contact.firstname, contact.lastname].filter(Boolean).join(' '), MAX_TEXT.name);
}

function contactFields(contact) {
  return {
    kvk: cut(contact.chamber_of_commerce, 40),
    btw: cut(contact.tax_number, 40),
    email: cut(contact.send_invoices_to_email || contact.email, 120),
    address: cut([contact.address1, contact.address2].filter(Boolean).join(', '), 120),
    city: cut([contact.zipcode, contact.city].filter(Boolean).join(' '), 80),
  };
}

// --- tax rates ----------------------------------------------------------------------------------

const REVERSE_CHARGE = /verlegd|reverse|intracom|\bicp\b|import/i;

/** id -> {percentage, problem}. A rate Lumika cannot use carries the reason in `problem`. */
export function readTaxRates(rows) {
  const rates = new Map();
  for (const row of rows ?? []) {
    if (!row || row.id === undefined) continue;
    const percentage = Number(row.percentage);
    let problem = '';
    if (!Number.isFinite(percentage) || !VAT_RATES.includes(percentage)) problem = `btw-tarief van ${Number.isFinite(percentage) ? `${percentage}%` : 'onbekend percentage'} kent Lumika niet`;
    else if (REVERSE_CHARGE.test(String(row.name ?? ''))) problem = 'verlegde btw of btw bij import kan Lumika niet per boeking vastleggen';
    rates.set(String(row.id), { percentage, problem });
  }
  return rates;
}

/** The one rate of all details, or a reason why there is none. */
function singleRate(details, rates) {
  if (!Array.isArray(details) || details.length === 0) return { problem: 'geen regels' };
  const found = new Set();
  for (const detail of details) {
    const rate = rates.get(String(detail?.tax_rate_id));
    if (!rate) return { problem: 'een btw-tarief is onbekend' };
    if (rate.problem) return { problem: rate.problem };
    found.add(rate.percentage);
  }
  if (found.size > 1) return { problem: `meerdere btw-tarieven (${[...found].sort((a, b) => b - a).map((p) => `${p}%`).join(' en ')}) op één document` };
  return { rate: [...found][0] };
}

// --- sales invoices -----------------------------------------------------------------------------

const SALE_STATES_OPEN = new Set(['open', 'pending_payment', 'late', 'reminded']);
const SALE_STATES_IGNORED = new Set(['draft', 'scheduled']);

/**
 * Invoice lines in Lumika's shape. The net amount of every line is the one Moneybird calculated (discount included),
 * so the lines add up to the total. Returns null when they do not.
 */
export function buildLines(details, net) {
  const lines = [];
  let sum = 0;
  for (const detail of details) {
    const amount = decimalToCents(detail.total_price_excl_tax_with_discount ?? detail.total_price_excl_tax);
    if (Number.isNaN(amount)) return null;
    const desc = cut(detail.description, MAX_TEXT.description);
    if (desc === '') return null;
    let qty100 = quantityToHundredths(detail.amount_decimal);
    let unit = Number.NaN;
    if (!Number.isNaN(qty100)) {
      unit = Math.round((amount * 100) / qty100);
      if (lineAmount({ qty100, unit }) !== amount) unit = Number.NaN;
    }
    if (Number.isNaN(unit)) {
      qty100 = 100;
      unit = amount;
    }
    const line = { desc, qty100, unit };
    const period = /^(\d{8})/.exec(String(detail.period ?? ''));
    const day = period ? `${period[1].slice(0, 4)}-${period[1].slice(4, 6)}-${period[1].slice(6, 8)}` : '';
    if (day && isValidIso(day)) line.date = day;
    lines.push(line);
    sum += amount;
  }
  return sum === net ? lines : null;
}

/**
 * @returns {{entry: object} | {skip: string} | {ignore: true}} an entry (without id and creation time) or the reason to skip
 */
export function mapSale(invoice, { rates, kor = false }) {
  const state = String(invoice?.state ?? '');
  if (SALE_STATES_IGNORED.has(state)) return { ignore: true };
  const label = `Factuur ${cut(invoice?.invoice_id, 40) || `(nog zonder nummer, ${invoice?.id})`}`;
  const skip = (reason) => ({ skip: reason, label });
  if (invoice?.id === undefined) return skip('de factuur heeft geen nummer in Moneybird');
  if (!SALE_STATES_OPEN.has(state) && state !== 'paid') return skip(state === 'uncollectible' ? 'als oninbaar afgeboekt; Lumika kent geen afboeking' : `onbekende status "${cut(state, 30)}"`);
  const number = cut(invoice.invoice_id, MAX_TEXT.number);
  if (number === '') return skip('geen factuurnummer');
  if (invoice.original_sales_invoice_id) return skip('creditfactuur; Lumika kent geen creditfacturen');
  if (invoice.currency && invoice.currency !== 'EUR') return skip(`niet in euro's (${cut(invoice.currency, 6)})`);
  const date = dayOf(invoice.invoice_date);
  if (date === '') return skip('de factuurdatum is niet te lezen');
  const party = contactName(invoice.contact);
  if (party === '') return skip('geen klantnaam');
  const net = decimalToCents(invoice.total_price_excl_tax);
  const gross = decimalToCents(invoice.total_price_incl_tax);
  if (Number.isNaN(net) || Number.isNaN(gross)) return skip('de bedragen zijn niet te lezen');
  if (net < 0 || (net === 0 && gross === 0)) return skip(net < 0 ? 'negatief bedrag (creditfactuur)' : 'bedrag is nul');
  const found = singleRate(invoice.details, rates);
  if (found.problem) return skip(found.problem);

  const warnings = [];
  const vatDifference = gross - net - vatOnNet(net, found.rate);
  if (vatDifference !== 0) warnings.push(`de btw wijkt ${Math.abs(vatDifference)} cent af van Moneybird; Lumika rekent de btw over het totaal`);
  if (kor && found.rate !== 0) warnings.push(`je valt onder de KOR: Lumika rekent geen btw, Moneybird rekende ${found.rate}%`);

  const lines = buildLines(invoice.details, net);
  const first = cut(invoice.details[0]?.description, MAX_TEXT.description);
  const entry = {
    type: 'inc',
    date,
    party,
    desc: cut(lines ? (lines.length > 1 ? `${lines[0].desc} e.a.` : lines[0].desc) : first || number, MAX_TEXT.description),
    amount: net,
    vatRate: found.rate,
    number,
    status: state === 'paid' ? 'paid' : 'open',
    paidDate: '',
    due: dayOf(invoice.due_date),
    x: {},
    src: `${SOURCE.sale}${invoice.id}`,
  };
  if (state === 'paid') {
    const payments = (invoice.payments ?? []).map((p) => dayOf(p?.payment_date)).filter(Boolean).sort();
    entry.paidDate = dayOf(invoice.paid_at) || payments.at(-1) || date;
  }
  const ref = cut(invoice.reference, MAX_TEXT.ref);
  if (lines) {
    const contact = invoice.contact ?? {};
    const buyer = contactFields(contact);
    entry.invoice = { delivery: date, buyer: { address: buyer.address, city: buyer.city, email: buyer.email, btw: buyer.btw }, lines };
    if (ref) entry.invoice.ref = ref;
    const sent = dayOf(invoice.sent_at);
    if (sent) entry.invoice.sentAt = Date.parse(`${sent}T12:00:00Z`);
  } else {
    if (ref) entry.ref = ref;
    warnings.push('de regels klopten niet met het totaal; alleen het totaalbedrag is overgenomen, zonder factuurregels');
  }
  return { entry, warnings, label };
}

// --- purchase invoices and receipts -------------------------------------------------------------

const DOC_STATES_OPEN = new Set(['open', 'pending_payment', 'late', 'reminded']);

const count = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const euro = (cents) => `€ ${(cents / 100).toFixed(2).replace('.', ',')}`;

/**
 * What was paid on a document: the payments on the document itself plus the payments of bank transactions that point to it
 * (`bankPayments`, by document id). A payment that is in both is counted once.
 * @returns {{count: number, cents: number, unreadable: boolean, lastDay: string}}
 */
export function paymentsOf(doc, bankPayments = new Map()) {
  const seen = new Set();
  const list = [];
  for (const payment of [...(Array.isArray(doc?.payments) ? doc.payments : []), ...(bankPayments.get(String(doc?.id)) ?? [])]) {
    if (!payment || typeof payment !== 'object') continue;
    if (payment.id !== undefined && payment.id !== null) {
      const key = String(payment.id);
      if (seen.has(key)) continue;
      seen.add(key);
    }
    list.push(payment);
  }
  const prices = list.map((payment) => decimalToCents(payment.price));
  const days = list.map((payment) => dayOf(payment.payment_date)).filter(Boolean).sort();
  return { count: list.length, cents: prices.filter((c) => !Number.isNaN(c)).reduce((sum, c) => sum + c, 0), unreadable: prices.some(Number.isNaN), lastDay: days.at(-1) ?? '' };
}

/** The payments of bank transactions, by the id of the purchase document they pay. */
export function bankPaymentsByDocument(mutations) {
  const out = new Map();
  for (const mutation of mutations ?? []) {
    for (const payment of mutation?.payments ?? []) {
      if (!payment || payment.invoice_type === 'SalesInvoice' || payment.invoice_id === undefined || payment.invoice_id === null) continue;
      const key = String(payment.invoice_id);
      out.set(key, [...(out.get(key) ?? []), { ...payment, payment_date: payment.payment_date ?? mutation.date }]);
    }
  }
  return out;
}

/**
 * A purchase invoice ('purchase') or a receipt ('receipt') as an expense. The amount is the total including btw.
 * With the state "saved" Moneybird does not say whether it was paid; then the payments decide (see `paymentsOf`): paid in full
 * is paid on the last payment day, anything else is booked as not yet paid. `basis` tells which of these it was.
 */
export function mapExpense(doc, kind, { rates, bankPayments = new Map() }) {
  const state = String(doc?.state ?? '');
  const reference = cut(doc?.reference, 40);
  const label = `${kind === 'receipt' ? 'Bon' : 'Inkoopfactuur'} ${reference || `(${doc?.id})`}`;
  const skip = (reason) => ({ skip: reason, label });
  if (doc?.id === undefined) return skip('geen nummer in Moneybird');
  if (state === 'new') return skip('nog niet verwerkt in Moneybird');
  if (state !== 'paid' && state !== 'saved' && !DOC_STATES_OPEN.has(state)) return skip(`onbekende status "${cut(state, 30)}"`);
  if (doc.revenue_invoice) return skip('een verkoopfactuur die als document is vastgelegd');
  if (doc.currency && doc.currency !== 'EUR') return skip(`niet in euro's (${cut(doc.currency, 6)})`);
  const date = dayOf(doc.date);
  if (date === '') return skip('de datum is niet te lezen');
  const gross = decimalToCents(doc.total_price_incl_tax);
  const net = decimalToCents(doc.total_price_excl_tax);
  if (Number.isNaN(gross) || Number.isNaN(net)) return skip('de bedragen zijn niet te lezen');
  if (gross <= 0) return skip(gross < 0 ? 'negatief bedrag (creditnota)' : 'bedrag is nul');
  const found = singleRate(doc.details, rates);
  if (found.problem) return skip(found.problem);

  const warnings = [];
  const vatDifference = gross - vatInGross(gross, found.rate) - net;
  if (vatDifference !== 0) warnings.push(`de btw wijkt ${Math.abs(vatDifference)} cent af van Moneybird; Lumika rekent de btw uit het totaal`);
  const payments = paymentsOf(doc, bankPayments);
  let paid = state === 'paid';
  let basis = '';
  if (state === 'saved') {
    if (payments.count === 0) basis = 'none';
    else if (payments.unreadable) {
      basis = 'unreadable';
      warnings.push('er is een betaling in Moneybird gevonden, maar het bedrag is niet te lezen; overgenomen als nog niet betaald');
    } else if (payments.cents >= gross) {
      basis = 'paid';
      paid = true;
    } else {
      basis = 'partial';
      warnings.push(`in Moneybird deels betaald (${euro(payments.cents)} van ${euro(gross)}); overgenomen als nog niet betaald`);
    }
  }
  const entry = {
    type: 'exp',
    date,
    party: contactName(doc.contact) || 'Onbekend',
    desc: cut(reference || doc.details?.[0]?.description, MAX_TEXT.description),
    amount: gross,
    vatRate: found.rate,
    cat: 'Overig',
    bizPct: 100,
    receipt: false,
    x: {},
    src: `${kind === 'receipt' ? SOURCE.receipt : SOURCE.purchase}${doc.id}`,
  };
  if (!paid) entry.status = 'open';
  else entry.paidDate = payments.lastDay || (state === 'paid' ? dayOf(doc.paid_at) : '') || date;
  return { entry, warnings, label, basis };
}

// --- contacts -----------------------------------------------------------------------------------

/** Contacts, with their type taken from how they were used on the fetched invoices and purchases. */
export function mapContacts(contacts, { customerIds, supplierIds }) {
  const out = [];
  const skipped = [];
  const seen = new Set();
  for (const contact of contacts ?? []) {
    const name = contactName(contact);
    if (name === '') {
      skipped.push({ label: `Contact ${contact?.id ?? ''}`.trim(), reason: 'geen naam' });
      continue;
    }
    const lower = name.toLowerCase();
    if (seen.has(lower)) {
      skipped.push({ label: name, reason: 'komt twee keer voor met dezelfde naam' });
      continue;
    }
    seen.add(lower);
    const id = String(contact.id);
    const customer = customerIds.has(id);
    const supplier = supplierIds.has(id);
    out.push({ name, type: customer && supplier ? 'beide' : supplier ? 'leverancier' : 'klant', ...contactFields(contact) });
  }
  return { contacts: out, skipped };
}

// --- bank transactions --------------------------------------------------------------------------

/**
 * One transaction as a bank line. The number of the counter account is never kept, and an account number
 * in the description is masked at once. `links` are the sources of the invoices it paid, resolved at booking.
 */
export function mapMutation(mutation, { documentSources }) {
  const id = mutation?.id;
  const label = `Transactie ${id}`;
  if (id === undefined) return { skip: 'geen nummer in Moneybird', label: 'Transactie' };
  const amount = decimalToCents(mutation.amount);
  if (Number.isNaN(amount) || amount === 0) return { skip: 'het bedrag is niet te lezen of nul', label };
  const date = dayOf(mutation.date);
  if (date === '') return { skip: 'de datum is niet te lezen', label };
  const clean = (text, max) => cut(maskIban(text), max);
  const links = [];
  let unresolved = false;
  for (const payment of mutation.payments ?? []) {
    const key = payment?.invoice_type === 'SalesInvoice' ? `${SOURCE.sale}${payment.invoice_id}` : documentSources.get(String(payment?.invoice_id));
    if (key) links.push(key);
    else unresolved = true;
  }
  const name = clean(mutation.contra_account_name, MAX_TEXT.name);
  return { line: { key: `${SOURCE.bank}${id}`, date, amount, name: name === '[IBAN]' ? '' : name, desc: clean(mutation.message, MAX_TEXT.source), links, unresolved }, label };
}

// --- the plan -----------------------------------------------------------------------------------

/**
 * Everything that would be added, and what is left out with its reason. Nothing is changed in `data`.
 * @returns {{contacts: object[], sales: object[], expenses: object[], bank: object[], skipped: {group: string, label: string, reason: string}[],
 *   known: {sales: number, expenses: number, bank: number, contacts: number}, ignored: {drafts: number}, notes: string[]}}
 */
export function buildPlan(raw, data) {
  const rates = readTaxRates(raw.taxRates);
  const kor = Boolean(data.company?.kor);
  const knownSources = new Set(data.entries.map((e) => e.src).filter(Boolean));
  const knownKeys = new Set(data.bankLines.map((l) => l.key));
  const usedNumbers = new Set(data.entries.filter((e) => e.type === 'inc' && e.number).map((e) => e.number));
  const plan = { contacts: [], sales: [], expenses: [], bank: [], skipped: [], known: { sales: 0, expenses: 0, bank: 0, contacts: 0 }, ignored: { drafts: 0 }, notes: [], stats: [] };
  const skip = (group, label, reason) => plan.skipped.push({ group, label, reason });

  const customerIds = new Set();
  const supplierIds = new Set();
  const documentSources = new Map();
  const numbersInPlan = new Set();

  for (const invoice of raw.sales ?? []) {
    if (invoice?.contact_id !== undefined && invoice.contact_id !== null) customerIds.add(String(invoice.contact_id));
    const result = mapSale(invoice, { rates, kor });
    if (result.ignore) {
      plan.ignored.drafts += 1;
      continue;
    }
    if (result.skip) {
      skip('Verkoopfacturen', result.label, result.skip);
      continue;
    }
    if (knownSources.has(result.entry.src)) {
      plan.known.sales += 1;
      continue;
    }
    if (usedNumbers.has(result.entry.number) || numbersInPlan.has(result.entry.number)) {
      skip('Verkoopfacturen', result.label, 'dit factuurnummer staat al in Lumika (zelf ingevoerd of dubbel)');
      continue;
    }
    numbersInPlan.add(result.entry.number);
    plan.sales.push({ ...result.entry, warnings: result.warnings });
  }

  const bankPayments = bankPaymentsByDocument(raw.mutations);
  const basisCount = { paid: 0, none: 0, partial: 0, unreadable: 0 };
  for (const [kind, rows] of [['purchase', raw.purchases], ['receipt', raw.receipts]]) {
    // Counts only (no names): what states and payments Moneybird sent, so a surprise in the real data is easy to see.
    const stat = { group: kind === 'receipt' ? 'Bonnen' : 'Inkoopfacturen', total: 0, states: new Map(), withOwnPayments: 0, withBankPayments: 0, withoutPayments: 0 };
    for (const doc of rows ?? []) {
      stat.total += 1;
      const stateName = String(doc?.state ?? '') || '(leeg)';
      stat.states.set(stateName, (stat.states.get(stateName) ?? 0) + 1);
      const own = Array.isArray(doc?.payments) && doc.payments.length > 0;
      const viaBank = bankPayments.has(String(doc?.id));
      if (own) stat.withOwnPayments += 1;
      if (viaBank) stat.withBankPayments += 1;
      if (!own && !viaBank) stat.withoutPayments += 1;
      if (doc?.contact_id !== undefined && doc.contact_id !== null) supplierIds.add(String(doc.contact_id));
      const result = mapExpense(doc, kind, { rates, bankPayments });
      if (result.basis) basisCount[result.basis] += 1;
      if (result.skip) {
        skip(kind === 'receipt' ? 'Bonnen' : 'Inkoopfacturen', result.label, result.skip);
        continue;
      }
      documentSources.set(String(doc.id), result.entry.src);
      if (knownSources.has(result.entry.src)) {
        plan.known.expenses += 1;
        continue;
      }
      plan.expenses.push({ ...result.entry, warnings: result.warnings });
    }
    plan.stats.push({ ...stat, states: [...stat.states].sort((a, b) => b[1] - a[1]) });
  }
  // Documents that were loaded earlier still count for linking bank lines.
  for (const entry of data.entries) {
    const match = /^moneybird:(pi|rc):(.+)$/.exec(entry.src ?? '');
    if (match && !documentSources.has(match[2])) documentSources.set(match[2], entry.src);
  }

  const contacts = mapContacts(raw.contacts, { customerIds, supplierIds });
  for (const contact of contacts.contacts) {
    const existing = data.contacts.find((c) => c.name.toLowerCase() === contact.name.toLowerCase());
    const adds = existing && (['kvk', 'btw', 'email', 'address', 'city'].some((f) => !existing[f] && contact[f]) || (existing.type !== contact.type && existing.type !== 'beide'));
    if (existing && !adds) plan.known.contacts += 1;
    else plan.contacts.push(contact);
  }
  for (const item of contacts.skipped) skip('Contacten', item.label, item.reason);

  for (const mutation of raw.mutations ?? []) {
    const result = mapMutation(mutation, { documentSources });
    if (result.skip) {
      skip('Banktransacties', result.label, result.skip);
      continue;
    }
    if (knownKeys.has(result.line.key)) {
      plan.known.bank += 1;
      continue;
    }
    plan.bank.push(result.line);
  }

  const savedTotal = basisCount.paid + basisCount.none + basisCount.partial + basisCount.unreadable;
  if (savedTotal) {
    plan.notes.push('Bij inkoopfacturen en bonnen met de Moneybird-status "opgeslagen" is de status zelf niet genoeg. Daar zijn de betalingen bekeken: de betalingen op het document zelf en de banktransacties die ernaar verwijzen.');
    if (basisCount.paid) plan.notes.push(`${count(basisCount.paid, 'document', 'documenten')} met de status "opgeslagen" ${basisCount.paid === 1 ? 'is' : 'zijn'} als betaald overgenomen, op de laatste betaaldatum in Moneybird.`);
    if (basisCount.none) plan.notes.push(`${count(basisCount.none, 'document', 'documenten')} met de status "opgeslagen" ${basisCount.none === 1 ? 'heeft' : 'hebben'} geen betaling in Moneybird en ${basisCount.none === 1 ? 'staat' : 'staan'} als nog niet betaald. Een betaling van vóór de begindatum of vanaf een niet gekozen rekening zie ik niet; koppel zo'n document later aan een bankregel.`);
    if (basisCount.partial + basisCount.unreadable) plan.notes.push(`${count(basisCount.partial + basisCount.unreadable, 'document', 'documenten')} met de status "opgeslagen" ${basisCount.partial + basisCount.unreadable === 1 ? 'is' : 'zijn'} deels betaald of met een onleesbaar betaalbedrag; ${basisCount.partial + basisCount.unreadable === 1 ? 'dat staat' : 'die staan'} als nog niet betaald, met een aandachtspunt.`);
    if (!raw.mutations?.length) plan.notes.push('Er zijn geen banktransacties opgehaald; daarom zijn alleen de betalingen op de documenten zelf meegeteld.');
  }
  if (plan.expenses.length) plan.notes.push('Alle kosten staan onder de categorie "Overig" en 100% zakelijk. Pas dat per uitgave aan.');
  plan.notes.push('Foto\'s en PDF\'s van bonnen worden niet overgenomen.');
  return plan;
}
