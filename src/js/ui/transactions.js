// Controller of the Bank page: filters, the "Transactie koppelen" window and its forms.
// The rules for what may be linked to what live in domain/bank-lines.js; this file only connects them to the screen.

import { parseMoney } from '../core/money.js';
import {
  bookExpenseFor,
  findLine,
  linkExpense,
  linkSales,
  markOther,
  markVat,
  markPrivate,
  unlinkLine,
} from '../domain/bank-lines.js';
import { isOpen } from '../domain/receipts.js';
import { store } from '../store/instance.js';
import { render } from './render.js';
import { finish } from './submit.js';
import { state } from './state.js';

const PAGE_SIZE = 100;

/** Opens the window for one line, on the tab that fits it (costs for money out, sales for money in). */
function openModal(id) {
  const line = findLine(store.data, id);
  if (!line) return;
  state.tx.modal = {
    id,
    kind: line.status === 'private' ? 'private' : 'business',
    tab: line.status === 'other' ? 'other' : line.amount < 0 ? 'costs' : 'sales',
    q: '',
    sel: line.status === 'linked' && line.amount >= 0 ? [...line.entryIds] : [],
    form: false,
    draft: {},
  };
  render();
}

const closeModal = () => {
  state.tx.modal = null;
};

/** Settles a result of the domain functions: an error stays in the window, success closes it. */
function settle(result, message) {
  if (result.error) {
    state.tx.modal.error = result.error;
    render();
    return;
  }
  closeModal();
  finish(message);
}

export const TX_ACTIONS = {
  'tx-open': (id) => openModal(id),
  'tx-close': () => {
    closeModal();
    render();
  },
  'tx-kind': (_id, button) => {
    const modal = state.tx.modal;
    if (!modal) return;
    modal.kind = button.dataset.k === 'private' ? 'private' : 'business';
    modal.error = '';
    render();
  },
  'tx-tab': (_id, button) => {
    const modal = state.tx.modal;
    if (!modal) return;
    modal.tab = button.dataset.t;
    modal.error = '';
    modal.form = false;
    render();
  },
  'tx-newexp': () => {
    state.tx.modal.form = !state.tx.modal.form;
    render();
  },
  'tx-link-exp': (_id, button) => settle(linkExpense(store.data, state.tx.modal.id, button.dataset.entry), 'Transactie gekoppeld aan de uitgave'),
  'tx-link-sales': () => {
    const { id, sel } = state.tx.modal;
    settle(linkSales(store.data, id, sel), 'Transactie gekoppeld aan de verkopen');
  },
  'tx-unlink': () => settle(unlinkLine(store.data, state.tx.modal.id), 'Koppeling verwijderd'),
  'tx-status': (_id, button) => {
    state.tx.status = button.dataset.f;
    state.tx.limit = PAGE_SIZE;
    render();
  },
  'tx-more': () => {
    state.tx.limit += PAGE_SIZE;
    render();
  },
  'tx-reset': () => {
    Object.assign(state.tx, { q: '', period: 'all', from: '', to: '', status: 'all', min: '', max: '', limit: PAGE_SIZE });
    render();
  },
};

/**
 * A change in one of the filter fields of the page or in the search box of the window (data-tx="field").
 * Typing redraws the page, so the cursor is put back where it was.
 */
export function onTxField(target, typing) {
  const tx = state.tx;
  const field = target.dataset.tx;
  const value = target.value;
  if (field === 'mq') {
    if (tx.modal) tx.modal.q = value;
  } else {
    tx[field] = value;
    tx.limit = PAGE_SIZE;
  }
  const caret = typing ? target.selectionStart : null;
  render();
  if (typing) {
    const next = document.querySelector(`[data-tx="${field}"]`);
    next?.focus();
    if (caret !== null) next?.setSelectionRange?.(caret, caret);
  }
}

/** Remembers what was typed in the window's forms, so a redraw (for example after adding a photo) loses nothing. */
export function onTxDraft(target) {
  if (state.tx.modal && target.name) state.tx.modal.draft[target.name] = target.value;
}

/** A sale was ticked or unticked in the "Verkoop" tab. */
export function onTxSale(target) {
  const modal = state.tx.modal;
  if (!modal) return;
  const id = target.dataset.txSale;
  modal.sel = target.checked ? [...new Set([...modal.sel, id])] : modal.sel.filter((x) => x !== id);
  modal.error = '';
  render();
}

/** A photo was added in the window: the new receipt is chosen for the expense being booked. */
export function chooseNewReceipt(ids) {
  const modal = state.tx.modal;
  if (!modal || !ids.length) return;
  modal.draft.receipt = ids[0];
  modal.form = true;
  render();
}

const fail = (message) => ({ error: message });

/** Form "txexp": a new expense for this payment. The amount of the bank is the amount of the expense. */
export function submitTxExpense(form, ctx) {
  const modal = state.tx.modal;
  if (!modal) return { error: 'Het venster is gesloten.' };
  const receipt = form.get('receipt');
  if (receipt && !ctx.data.receipts.some((r) => r.id === receipt && isOpen(r))) return fail('Deze bon bestaat niet meer of is al gekoppeld.');
  if (form.get('party') === '') return fail('Vul in aan wie je betaalde.');
  const vat = Number(form.get('vatRate') || 21);
  if (!ctx.kor && ![21, 9, 0].includes(vat)) return fail('Kies een btw-tarief.');
  const result = bookExpenseFor(ctx.data, modal.id, { party: form.get('party'), desc: form.get('desc'), cat: form.get('cat'), vatRate: vat, receipt });
  if (result.error) return fail(result.error);
  closeModal();
  return { message: 'Uitgave geboekt en gekoppeld' };
}

/** Form "txother": mark the line as "overig" with a reason. */
export function submitTxOther(form, ctx) {
  const modal = state.tx.modal;
  if (!modal) return { error: 'Het venster is gesloten.' };
  const result = markOther(ctx.data, modal.id, form.get('note'));
  if (result.error) return fail(result.error);
  closeModal();
  return { message: 'Gemarkeerd als overig' };
}

/** Form "txvat": the line is a payment to (or refund from) the tax office. */
export function submitTxVat(_form, ctx) {
  const modal = state.tx.modal;
  if (!modal) return { error: 'Het venster is gesloten.' };
  const result = markVat(ctx.data, modal.id);
  if (result.error) return fail(result.error);
  closeModal();
  return { message: 'Vastgelegd als btw-betaling' };
}

/** Form "txprivate": a private deposit or withdrawal. */
export function submitTxPrivate(form, ctx) {
  const modal = state.tx.modal;
  if (!modal) return { error: 'Het venster is gesloten.' };
  const result = markPrivate(ctx.data, modal.id, form.get('note'));
  if (result.error) return fail(result.error);
  closeModal();
  return { message: 'Gemarkeerd als privé' };
}

/** Reads the amount filters (euros as typed) into cents, or NaN when empty or not a number. */
export const filterAmount = (raw) => {
  const text = String(raw ?? '').trim();
  if (text === '') return Number.NaN;
  const cents = parseMoney(text);
  return Number.isNaN(cents) ? Number.NaN : Math.abs(cents);
};
