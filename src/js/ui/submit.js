// Form handling. Every handler returns {error} | {message} | {confirm: {message, apply}}; this file
// then stores the data and redraws. Handlers change `ctx.data` directly only when they succeed.

import { RECURRING_CONFIRM_THRESHOLD, RECURRING_HARD_LIMIT, VAT_RATES } from '../constants.js';
import { nowMs } from '../core/clock.js';
import { findById, upsert } from '../core/collections.js';
import { addDays, formatDate, isValidIso, yearOf } from '../core/dates.js';
import { newId } from '../core/ids.js';
import { parseMoney } from '../core/money.js';
import { ensureContact } from '../domain/contacts.js';
import { nextNumber } from '../domain/numbering.js';
import { generateFor, previewDue, resetNext } from '../domain/recurring.js';
import { allModules, isModuleOn } from '../modules/registry.js';
import { store } from '../store/instance.js';
import { readExtras } from './components/extras.js';
import { buildContext } from './context.js';
import { $ } from './dom.js';
import { readForm } from './form.js';
import { submitBankConnect, submitBankFetch } from './bank.js';
import { submitInvoice } from './invoices.js';
import { submitImportMapping, submitImportRule } from './importer.js';
import { submitReceipt, submitReceiptBook, submitReceiptLink } from './receipts.js';
import { submitTxExpense, submitTxOther, submitTxPrivate, submitTxVat } from './transactions.js';
import { render } from './render.js';
import { state } from './state.js';
import { toast } from './toast.js';

const moduleSelection = (form) => Object.fromEntries(allModules().map((m) => [m.id, form.has(`mod_${m.id}`)]));
const validRate = (value) => VAT_RATES.includes(Number(value));

function submitWelcome(form, ctx) {
  const { company } = ctx.data;
  company.name = form.get('name');
  company.kor = form.get('kor') === 'yes';
  company.modules = moduleSelection(form);
  ctx.data.setup = true;
  state.route = 'overzicht';
  location.hash = 'overzicht';
  return { message: '' };
}

function submitSettings(form, ctx) {
  const payDays = Number(form.get('payDays'));
  const reservePct = Number(form.get('reservePct'));
  if (!Number.isInteger(payDays) || payDays < 0 || payDays > 365) return { error: 'De betaaltermijn is een heel aantal dagen tussen 0 en 365.' };
  if (!Number.isInteger(reservePct) || reservePct < 0 || reservePct > 100) return { error: 'Het percentage om opzij te zetten is een heel getal tussen 0 en 100.' };
  const email = form.get('email');
  if (email !== '' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { error: 'Controleer het e-mailadres van je bedrijf.' };
  const iban = form.get('iban').replace(/\s+/g, '').toUpperCase();
  if (iban !== '' && !/^[A-Z]{2}\d{2}[A-Z0-9]{8,30}$/.test(iban)) return { error: 'Controleer je IBAN. Een Nederlands IBAN begint met NL en heeft 18 tekens.' };
  Object.assign(ctx.data.company, {
    name: form.get('name'),
    kvk: form.get('kvk'),
    btw: form.get('btw'),
    street: form.get('street'),
    city: form.get('city'),
    email,
    phone: form.get('phone'),
    iban,
    invoiceNote: form.get('invoiceNote'),
    payDays,
    reservePct,
    kor: form.has('kor'),
    autoNumber: form.has('autoNumber'),
    modules: moduleSelection(form),
  });
  return { message: 'Instellingen opgeslagen' };
}

function submitSale(form, ctx) {
  const { data } = ctx;
  const date = form.get('date');
  const amount = parseMoney(form.get('amount'));
  if (!isValidIso(date)) return { error: 'Kies een datum.' };
  if (Number.isNaN(amount)) return { error: 'Vul het bedrag in, bijvoorbeeld 450,00. Gebruik een min voor een creditnota.' };
  const extras = readExtras(ctx, 'inc', form, 'x_');
  if (extras.error) return { error: extras.error };
  if (!ctx.kor && !validRate(form.get('vatRate') || 0)) return { error: 'Kies een btw-tarief.' };

  const old = findById(data.entries, ctx.state.edit ?? '');
  const previous = old?.type === 'inc' ? old : undefined;
  const paid = form.has('paid');
  const entry = {
    ...previous,
    id: previous?.id ?? newId(),
    type: 'inc',
    date,
    party: form.get('party'),
    desc: form.get('desc'),
    amount,
    vatRate: ctx.kor ? 0 : Number(form.get('vatRate') || 0),
    x: { ...previous?.x, ...extras.x },
    createdAt: previous?.createdAt ?? nowMs(),
    status: paid ? 'paid' : 'open',
    paidDate: paid ? (previous?.status === 'paid' ? previous.paidDate : date) : '',
    due: previous && previous.date === date && previous.due ? previous.due : addDays(date, data.company.payDays),
    number: form.get('number') || previous?.number || (data.company.autoNumber ? nextNumber(data.entries, yearOf(date)) : ''),
  };
  upsert(data.entries, previous, entry);
  ensureContact(data, entry.party, 'klant');
  state.year = yearOf(date);
  return { message: previous ? 'Verkoop gewijzigd' : 'Verkoop toegevoegd' };
}

function submitExpense(form, ctx) {
  const { data } = ctx;
  const date = form.get('date');
  const amount = parseMoney(form.get('amount'));
  const pct = Number(form.get('bizPct'));
  if (!isValidIso(date)) return { error: 'Kies een datum.' };
  if (Number.isNaN(amount) || amount === 0) return { error: 'Vul het bedrag in als bedrag, bijvoorbeeld 36,00.' };
  if (!(pct >= 1 && pct <= 100)) return { error: 'Het zakelijke percentage ligt tussen 1 en 100.' };
  const extras = readExtras(ctx, 'exp', form, 'x_');
  if (extras.error) return { error: extras.error };
  if (!ctx.kor && !validRate(form.get('vatRate') || 0)) return { error: 'Kies een btw-tarief.' };

  const old = findById(data.entries, ctx.state.edit ?? '');
  const previous = old?.type === 'exp' ? old : undefined;
  const entry = {
    ...previous,
    id: previous?.id ?? newId(),
    type: 'exp',
    date,
    party: form.get('party'),
    desc: form.get('desc'),
    amount,
    vatRate: ctx.kor ? 0 : Number(form.get('vatRate') || 0),
    cat: form.get('cat') || 'Overig',
    bizPct: Math.round(pct),
    receipt: form.has('receipt'),
    x: { ...previous?.x, ...extras.x },
    createdAt: previous?.createdAt ?? nowMs(),
  };
  if (form.has('foreign')) entry.foreign = true;
  else delete entry.foreign;
  // Paid on the expense date unless marked "still to pay"; an expense that was open and is now paid is paid today.
  if (form.has('unpaid')) {
    entry.status = 'open';
    delete entry.paidDate;
  } else {
    delete entry.status;
    if (previous?.status === 'open') entry.paidDate = ctx.today;
  }
  upsert(data.entries, previous, entry);
  ensureContact(data, entry.party, 'leverancier');
  state.year = yearOf(date);
  return { message: previous ? 'Uitgave gewijzigd' : 'Uitgave toegevoegd' };
}

function submitRecurring(form, ctx) {
  const { data } = ctx;
  const kind = form.get('kind') === 'inc' ? 'inc' : 'exp';
  const amount = parseMoney(form.get('amount'));
  const start = form.get('start');
  const end = form.get('end');
  const pct = Number(form.get('bizPct') || 100);
  const every = form.get('every');
  if (!form.get('desc')) return { error: 'Vul een omschrijving in.' };
  if (Number.isNaN(amount) || amount === 0) return { error: 'Vul het bedrag in, bijvoorbeeld 36,00.' };
  if (!isValidIso(start)) return { error: 'Kies de datum van de eerste boeking.' };
  if (end && (!isValidIso(end) || end < start)) return { error: 'De laatste boeking ligt niet voor de eerste.' };
  if (kind === 'exp' && !(pct >= 1 && pct <= 100)) return { error: 'Het zakelijke percentage ligt tussen 1 en 100.' };
  if (!['month', 'quarter', 'year'].includes(every)) return { error: 'Kies hoe vaak de boeking terugkomt.' };
  if (!ctx.kor && !validRate(form.get('vatRate') || 0)) return { error: 'Kies een btw-tarief.' };
  const extras = readExtras(ctx, kind, form, kind === 'inc' ? 'xi_' : 'xe_');
  if (extras.error) return { error: extras.error };

  const found = findById(data.recurring, ctx.state.edit ?? '');
  const old = found && !found.module ? found : undefined;
  const item = {
    k: 0,
    last: '',
    ...old,
    id: old?.id ?? newId(),
    kind,
    party: form.get('party'),
    desc: form.get('desc'),
    amount,
    vatRate: ctx.kor ? 0 : Number(form.get('vatRate') || 0),
    cat: form.get('cat') || 'Overig',
    bizPct: kind === 'exp' ? Math.round(pct) : 100,
    every,
    start,
    end,
    x: extras.x,
  };
  const moved = !old || old.start !== start || old.every !== every;
  const simulated = { ...item };
  if (moved) resetNext(simulated);
  const preview = previewDue(simulated, ctx.today);
  if (preview.count > RECURRING_HARD_LIMIT) {
    return { error: `Dit zou meer dan ${RECURRING_HARD_LIMIT} boekingen aanmaken. Kies een latere datum voor de eerste boeking.` };
  }

  const commit = () => {
    if (moved) resetNext(item);
    upsert(data.recurring, old, item);
    ensureContact(data, item.party, kind === 'inc' ? 'klant' : 'leverancier');
    generateFor(data, item, ctx.today);
    return { message: old ? 'Terugkerende boeking gewijzigd' : 'Terugkerende boeking toegevoegd' };
  };
  if (preview.count > RECURRING_CONFIRM_THRESHOLD) {
    return {
      confirm: {
        message: `Dit maakt ${preview.count} boekingen aan, van ${formatDate(preview.first)} tot ${formatDate(preview.last)}. Wil je doorgaan?`,
        apply: commit,
      },
    };
  }
  return commit();
}

function submitContact(form, ctx) {
  if (!form.get('name')) return { error: 'Vul een naam in.' };
  const old = findById(ctx.data.contacts, ctx.state.edit ?? '');
  const type = ['klant', 'leverancier', 'beide'].includes(form.get('type')) ? form.get('type') : 'klant';
  upsert(ctx.data.contacts, old, {
    ...old,
    id: old?.id ?? newId(),
    name: form.get('name'),
    type,
    kvk: form.get('kvk'),
    btw: form.get('btw'),
    email: form.get('email'),
    address: form.get('address'),
    city: form.get('city'),
    note: form.get('note'),
  });
  return { message: old ? 'Contact gewijzigd' : 'Contact toegevoegd' };
}

function submitPrivate(form, ctx) {
  const { data } = ctx;
  const date = form.get('date');
  const amount = parseMoney(form.get('amount'));
  const dir = form.get('dir');
  if (!isValidIso(date)) return { error: 'Kies een datum.' };
  if (Number.isNaN(amount) || amount <= 0) return { error: 'Vul een bedrag in dat groter is dan nul, bijvoorbeeld 15,00.' };
  if (dir !== 'in' && dir !== 'out') return { error: 'Kies of het een storting of een opname is.' };
  const old = findById(data.entries, ctx.state.edit ?? '');
  const previous = old?.type === 'prv' ? old : undefined;
  const entry = {
    ...previous,
    id: previous?.id ?? newId(),
    type: 'prv',
    date,
    party: '',
    desc: form.get('desc'),
    amount,
    dir,
    natura: dir === 'in' && form.has('natura'),
    x: {},
    createdAt: previous?.createdAt ?? nowMs(),
  };
  upsert(data.entries, previous, entry);
  state.year = yearOf(date);
  return { message: previous ? 'Privé-boeking gewijzigd' : 'Privé-boeking toegevoegd' };
}

function submitOpening(form, ctx) {
  const date = form.get('date');
  const read = (name, { negative = false } = {}) => {
    const raw = form.get(name);
    if (raw === '') return 0;
    const cents = parseMoney(raw);
    if (Number.isNaN(cents) || (!negative && cents < 0)) return Number.NaN;
    return cents;
  };
  const values = { bank: read('bank', { negative: true }), fixedAssets: read('fixedAssets'), otherReceivables: read('otherReceivables'), vat: read('vat'), debts: read('debts') };
  const bad = Object.entries(values).find(([, v]) => Number.isNaN(v));
  if (bad) return { error: 'Vul bedragen in zoals 1.250,00. Alleen het banksaldo mag negatief zijn.' };
  if (date !== '' && !isValidIso(date)) return { error: 'Kies een geldige datum.' };
  const anything = Object.values(values).some((v) => v !== 0);
  if (date === '' && anything) return { error: 'Kies de datum waarop deze bedragen gelden.' };
  ctx.data.opening = { date, ...values, vat: form.get('vatKind') === 'receive' ? -values.vat : values.vat };
  return { message: 'Beginbalans opgeslagen' };
}

function submitVatPayment(form, ctx) {
  const { data } = ctx;
  const date = form.get('date');
  const amount = parseMoney(form.get('amount'));
  if (!isValidIso(date)) return { error: 'Kies een datum.' };
  if (Number.isNaN(amount) || amount <= 0) return { error: 'Vul een bedrag in dat groter is dan nul, bijvoorbeeld 480,00.' };
  const old = findById(data.vatPayments, ctx.state.edit ?? '');
  const entry = { id: old?.id ?? newId(), date, amount: form.get('kind') === 'refund' ? -amount : amount, note: form.get('note') };
  if (old?.lineId) entry.lineId = old.lineId;
  upsert(data.vatPayments, old, entry);
  return { message: old ? 'Btw-betaling gewijzigd' : 'Btw-betaling toegevoegd' };
}

const CORE_HANDLERS = {
  opening: submitOpening,
  vatpay: submitVatPayment,
  welcome: submitWelcome,
  settings: submitSettings,
  inc: submitSale,
  invoice: submitInvoice,
  exp: submitExpense,
  rec: submitRecurring,
  contact: submitContact,
  prv: submitPrivate,
  impmap: submitImportMapping,
  imprule: submitImportRule,
  bankconnect: submitBankConnect,
  bankfetch: submitBankFetch,
  rcpt: submitReceipt,
  rlink: submitReceiptLink,
  rbook: submitReceiptBook,
  txexp: submitTxExpense,
  txother: submitTxOther,
  txvat: submitTxVat,
  txprivate: submitTxPrivate,
};

function showError(formElement, message) {
  const element = $('.err', formElement);
  if (!element) return;
  element.textContent = message;
  element.hidden = !message;
}

/** Stores the data after a successful change and redraws. */
export function finish(message) {
  state.edit = null;
  state.confirm = null;
  state.pending = null;
  store.save();
  render();
  if (message) toast(message);
}

export function handleSubmit(formElement) {
  const kind = formElement.dataset.form;
  state.pending = null;
  const ctx = buildContext();
  const form = readForm(formElement);
  const owner = allModules().find((m) => m.submitKinds?.includes(kind) && isModuleOn(ctx.data, m.id));
  const handler = CORE_HANDLERS[kind];
  const result = handler ? handler(form, ctx) : owner?.handleSubmit(kind, form, ctx);
  if (!result) return;
  if (result.error) return showError(formElement, result.error);
  if (result.confirm) {
    state.pending = result.confirm;
    render();
    return;
  }
  finish(result.message);
}
