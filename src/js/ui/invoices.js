// Invoices: saving the form, the buttons on an invoice (PDF, share, print) and the helpers of the line editor.
// The invoice is stored as a sale with an `invoice` (see domain/invoice.js), so reports and btw need nothing new.

import { INVOICE_LIMITS, MAX_CENTS, VAT_RATES } from '../constants.js';
import { nowMs } from '../core/clock.js';
import { findById, upsert } from '../core/collections.js';
import { addDays, isValidIso, yearOf } from '../core/dates.js';
import { newId } from '../core/ids.js';
import { parseMoney } from '../core/money.js';
import { rememberCustomer } from '../domain/contacts.js';
import { invoiceModel, invoiceNet, isInvoice, parseQuantity } from '../domain/invoice.js';
import { nextInvoiceNumber } from '../domain/numbering.js';
import { invoicePdf, invoicesPdf } from '../pdf/invoice.js';
import { store } from '../store/instance.js';
import { $ } from './dom.js';
import { saveBytes } from './files.js';
import { toast } from './toast.js';
import { updatePreview } from './preview.js';
import { lineRow } from './views/invoice.js';
import { buildContext } from './context.js';

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Reads the lines of the form. Rows with nothing filled in are skipped; a half filled row is an error. */
function readLines(form) {
  const descs = form.all('line_desc');
  const quantities = form.all('line_qty');
  const units = form.all('line_unit');
  const dates = form.all('line_date');
  const lines = [];
  for (let i = 0; i < descs.length; i += 1) {
    if (descs[i] === '' && units[i] === '') continue;
    const where = `Regel ${i + 1}`;
    if (descs[i] === '') return { error: `${where}: vul een omschrijving in.` };
    const qty100 = parseQuantity(quantities[i]);
    if (Number.isNaN(qty100)) return { error: `${where}: vul een aantal in, bijvoorbeeld 2 of 1,5.` };
    const unit = parseMoney(units[i]);
    if (Number.isNaN(unit)) return { error: `${where}: vul de prijs in, bijvoorbeeld 45,00. Gebruik een min voor een korting.` };
    if (dates[i] !== '' && !isValidIso(dates[i])) return { error: `${where}: kies een geldige datum, of laat het veld leeg.` };
    lines.push({ desc: descs[i], qty100, unit, ...(dates[i] ? { date: dates[i] } : {}) });
  }
  if (lines.length === 0) return { error: 'Vul minstens één regel in met een omschrijving en een prijs.' };
  if (lines.length > INVOICE_LIMITS.lines) return { error: `Een factuur heeft maximaal ${INVOICE_LIMITS.lines} regels.` };
  return { lines };
}

export function submitInvoice(form, ctx) {
  const { data } = ctx;
  const date = form.get('date');
  const delivery = form.get('delivery') || date;
  if (!isValidIso(date)) return { error: 'Kies de factuurdatum.' };
  if (!isValidIso(delivery)) return { error: 'Kies een geldige leverdatum.' };
  const party = form.get('party');
  if (party === '') return { error: 'Vul de naam van je klant in.' };
  const buyerEmail = form.get('buyerEmail');
  if (buyerEmail !== '' && !EMAIL.test(buyerEmail)) return { error: 'Controleer het e-mailadres van de klant.' };
  if (!ctx.kor && !VAT_RATES.includes(Number(form.get('vatRate') || 0))) return { error: 'Kies een btw-tarief.' };
  const read = readLines(form);
  if (read.error) return read;
  const net = invoiceNet(read.lines);
  if (Math.abs(net) > MAX_CENTS) return { error: 'Het totaalbedrag van de factuur is te groot.' };

  const found = findById(data.entries, ctx.state.param);
  const previous = isInvoice(found) ? found : undefined;
  const number = form.get('number') || previous?.number || (data.company.autoNumber ? nextInvoiceNumber(data, yearOf(date)) : '');
  if (number === '') return { error: 'Vul een factuurnummer in: automatisch nummeren staat uit in Instellingen.' };
  if (data.entries.some((e) => e.type === 'inc' && e.id !== previous?.id && e.number === number)) return { error: `Factuurnummer ${number} is al gebruikt. Elke factuur heeft een eigen nummer.` };

  const buyer = { address: form.get('buyerAddress'), city: form.get('buyerCity'), email: buyerEmail, btw: form.get('buyerBtw') };
  const paid = form.has('paid');
  const first = read.lines[0].desc;
  const note = form.get('note');
  const ref = form.get('ref');
  const invoice = { ...previous?.invoice, delivery, buyer, lines: read.lines };
  if (note) invoice.note = note;
  else delete invoice.note;
  if (ref) invoice.ref = ref;
  else delete invoice.ref;
  const entry = {
    ...previous,
    id: previous?.id ?? newId(),
    type: 'inc',
    date,
    party,
    desc: (read.lines.length > 1 ? `${first} e.a.` : first).slice(0, 300),
    amount: net,
    vatRate: ctx.kor ? 0 : Number(form.get('vatRate') || 0),
    x: previous?.x ?? {},
    createdAt: previous?.createdAt ?? nowMs(),
    status: paid ? 'paid' : 'open',
    paidDate: paid ? (previous?.status === 'paid' ? previous.paidDate : date) : '',
    due: previous && previous.date === date && previous.due ? previous.due : addDays(date, data.company.payDays),
    number,
    invoice,
  };
  upsert(data.entries, previous, entry);
  if (form.has('remember')) rememberCustomer(data, { name: party, ...buyer });
  ctx.state.year = yearOf(date);
  location.hash = `factuurweergave/${entry.id}`;
  return { message: previous ? 'Factuur gewijzigd' : `Factuur ${number} gemaakt` };
}

/** When a known customer is chosen, fills in the address details that are still empty. */
export function fillCustomer(formElement) {
  const name = formElement.elements.party?.value.trim().toLowerCase();
  const contact = store.data.contacts.find((c) => c.name.toLowerCase() === name);
  if (!contact) return;
  const fields = { buyerAddress: contact.address, buyerCity: contact.city, buyerEmail: contact.email, buyerBtw: contact.btw };
  for (const [field, value] of Object.entries(fields)) {
    const input = formElement.elements[field];
    if (input && value && input.value.trim() === '') input.value = value;
  }
}

const fileName = (number) => `factuur-${String(number).replace(/[^A-Za-z0-9._-]+/g, '-')}.pdf`;

export function invoiceFile(id) {
  const entry = store.data.entries.find((e) => e.id === id && isInvoice(e));
  if (!entry) return null;
  return { name: fileName(entry.number), bytes: invoicePdf(invoiceModel(store.data, entry)), number: entry.number };
}

/** One PDF with these invoices after each other (ids that are no invoice are skipped). */
export function invoicesFile(ids) {
  const entries = store.data.entries.filter((e) => ids.includes(e.id) && isInvoice(e));
  if (entries.length === 0) return null;
  if (entries.length === 1) return invoiceFile(entries[0].id);
  const bytes = invoicesPdf(entries.map((e) => invoiceModel(store.data, e)));
  return { name: `facturen-${entries.length}.pdf`, bytes, number: '' };
}

export const INVOICE_ACTIONS = {
  'inv-line-add': () => {
    const form = $('form[data-form=invoice]');
    if (!form) return;
    $('[data-lines]', form).insertAdjacentHTML('beforeend', lineRow(buildContext()));
    const rows = form.querySelectorAll('[data-line]');
    rows[rows.length - 1].querySelector('input')?.focus();
  },
  'inv-line-del': (_id, button) => {
    const form = button.closest('form');
    const rows = form.querySelectorAll('[data-line]');
    if (rows.length > 1) button.closest('[data-line]').remove();
    else for (const input of rows[0].querySelectorAll('input')) input.value = input.name === 'line_qty' ? '1' : '';
    updatePreview(form);
  },
  'inv-pdf': async (id) => {
    const file = invoiceFile(id);
    if (!file) return;
    const result = await saveBytes(file.name, file.bytes, 'application/pdf');
    if (result === 'failed') toast('PDF opslaan lukte niet in deze weergave');
  },
  'inv-share': async (id) => {
    const file = invoiceFile(id);
    if (!file) return;
    const shared = new File([file.bytes], file.name, { type: 'application/pdf' });
    try {
      if (navigator.canShare?.({ files: [shared] })) {
        await navigator.share({ files: [shared], title: `Factuur ${file.number}` });
        return;
      }
    } catch (error) {
      if (error?.name === 'AbortError') return; // the person closed the share sheet
    }
    const result = await saveBytes(file.name, file.bytes, 'application/pdf');
    if (result === 'failed') toast('Delen lukte niet in deze weergave');
  },
  'inv-print': () => globalThis.print(),
};
