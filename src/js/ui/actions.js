// Click actions (buttons with data-act). Each one changes data or interface state, then redraws.

import { releaseBankLines, releaseVatLine } from '../domain/bank-lines.js';
import { buildDemoData } from '../demo/demo-data.js';
import { nowMs, today } from '../core/clock.js';
import { findById, removeById } from '../core/collections.js';
import { yearOf } from '../core/dates.js';
import { buildYearCsv } from '../domain/export.js';
import { isInvoice } from '../domain/invoice.js';
import { autoGenerate, generateFor } from '../domain/recurring.js';
import { allModules } from '../modules/registry.js';
import { linkReceipt, releaseReceipts, receiptsOf, removeReceipt, unlinkReceipt } from '../domain/receipts.js';
import { buildBackup, parseBackupFile } from '../store/backup.js';
import { DataError } from '../store/readers.js';
import { blobToDataUrl, clearPhotos, dataUrlToBlob, getPhoto, pruneToIds, putPhoto } from '../store/photos.js';
import { clearLink } from '../store/bank-link.js';
import { store } from '../store/instance.js';
import { BANK_ACTIONS } from './bank.js';
import { IMPORT_ACTIONS } from './importer.js';
import { buildContext } from './context.js';
import { DASHBOARD_ACTIONS } from './dashboard.js';
import { INVOICE_ACTIONS } from './invoices.js';
import { LOGO_ACTIONS } from './logo.js';
import { MAIL_ACTIONS } from './mail.js';
import { REPORT_ACTIONS } from './report-actions.js';
import { TX_ACTIONS } from './transactions.js';
import { VAULT_ACTIONS } from './vault-actions.js';
import { forgetAllPhotos, forgetPhoto } from './photo-dom.js';
import { dropPhoto } from './receipts.js';
import { saveFile } from './files.js';
import { render } from './render.js';
import { finish } from './submit.js';
import { state } from './state.js';
import { toast } from './toast.js';

function removeItem(data, id) {
  releaseVatLine(data, findById(data.vatPayments, id));
  for (const list of [data.entries, data.recurring, data.contacts, data.importRules, data.vatPayments]) {
    if (removeById(list, id)) return;
  }
  for (const mod of allModules()) {
    for (const list of mod.collections?.(data) ?? []) {
      if (removeById(list, id)) {
        mod.onRemove?.(id, data);
        return;
      }
    }
  }
}

/** Makes `data` the app's data, then books whatever recurring bookings are due. */
function adopt(data, photos = {}) {
  store.replace(data);
  const { created, held } = autoGenerate(store.data, today());
  state.held = held;
  if (created > 0) store.save();
  syncPhotos(data, photos);
}

/** Writes the photos that came with a backup and drops photos that belong to no receipt. */
async function syncPhotos(data, photos) {
  try {
    for (const [id, url] of Object.entries(photos)) {
      await putPhoto(id, dataUrlToBlob(url));
      forgetPhoto(id);
    }
    await pruneToIds(data.receipts.map((r) => r.id));
  } catch {
    toast('Niet alle foto\'s uit de back-up konden worden bewaard');
  }
  render();
}

/** Backup photos as receipt id to JPEG data URL. Receipts whose photo is missing are skipped. */
async function collectPhotos(receipts) {
  const photos = {};
  for (const receipt of receipts) {
    const blob = await getPhoto(receipt.id);
    if (blob) photos[receipt.id] = await blobToDataUrl(blob);
  }
  return photos;
}

async function makeBackup() {
  const previous = store.data.company.lastBackup;
  const withPhotos = store.data.receipts.length > 0 && document.querySelector('#bk-photos')?.checked !== false;
  const photos = withPhotos ? await collectPhotos(store.data.receipts) : null;
  store.data.company.lastBackup = nowMs(); // set before writing, so the file itself does not look old once restored
  const result = await saveFile(`lumika-back-up-${today()}.json`, buildBackup(store.data, new Date(), photos), 'application/json');
  if (result !== 'saved') store.data.company.lastBackup = previous;
  if (result === 'saved') {
    store.save();
    render();
    toast('Back-up gemaakt');
  } else if (result === 'failed') {
    toast('Back-up maken lukte niet in deze weergave');
  }
}

async function exportCsv() {
  const ctx = buildContext();
  const result = await saveFile(`lumika-${ctx.year}.csv`, buildYearCsv(ctx), 'text/csv');
  if (result === 'failed') toast('Exporteren lukte niet in deze weergave');
}

/** Reads a chosen backup file. Nothing is replaced until the person confirms (or when the app is still empty). */
export function readRestoreFile(file) {
  const reader = new FileReader();
  reader.onload = () => {
    try {
      const { data, photos } = parseBackupFile(String(reader.result));
      if (!store.data.setup) {
        data.demo = false;
        adopt(data, photos);
        state.route = 'overzicht';
        location.hash = 'overzicht';
        render();
        toast('Back-up teruggezet');
        return;
      }
      state.restore = data;
      state.restorePhotos = photos;
      state.route = 'instellingen';
      location.hash = 'instellingen';
      render();
    } catch (error) {
      if (!(error instanceof DataError)) throw error;
      toast(`Deze back-up kan niet worden teruggezet: ${error.message}`);
    }
  };
  reader.onerror = () => toast('Het bestand kon niet worden gelezen');
  reader.readAsText(file);
}

/** Deletes a receipt (with its photo) or any other item. An expense's receipts stay, or go with it. */
function deleteItem(id, withPhotos) {
  const receipt = store.data.receipts.find((r) => r.id === id);
  if (receipt) {
    removeReceipt(store.data, id);
    dropPhoto(id);
  } else {
    const linked = receiptsOf(store.data, id);
    if (withPhotos) {
      for (const r of linked) {
        removeReceipt(store.data, r.id);
        dropPhoto(r.id);
      }
    } else {
      releaseReceipts(store.data, id);
    }
    releaseBankLines(store.data, id);
    removeItem(store.data, id);
  }
  if (state.edit === id) state.edit = null;
  state.confirm = null;
  store.save();
  render();
  toast('Verwijderd');
}

const ACTIONS = {
  ...IMPORT_ACTIONS,
  ...BANK_ACTIONS,
  ...TX_ACTIONS,
  ...DASHBOARD_ACTIONS,
  ...REPORT_ACTIONS,
  ...VAULT_ACTIONS,
  ...INVOICE_ACTIONS,
  ...MAIL_ACTIONS,
  ...LOGO_ACTIONS,
  edit: (id) => {
    // An invoice is changed on the invoice form, which keeps its lines and the total together.
    if (isInvoice(findById(store.data.entries, id))) {
      location.hash = `factuur/${id}`;
      return;
    }
    state.edit = id;
    state.confirm = null;
    render();
  },
  cancel: () => {
    state.edit = null;
    render();
  },
  del: (id) => {
    state.confirm = id;
    render();
  },
  'del-no': () => {
    state.confirm = null;
    render();
  },
  'del-yes': (id) => deleteItem(id, false),
  'del-yes-photos': (id) => deleteItem(id, true),
  paid: (id) => {
    const entry = store.data.entries.find((e) => e.id === id && e.type === 'inc');
    if (!entry) return;
    const wasPaid = entry.status === 'paid';
    entry.status = wasPaid ? 'open' : 'paid';
    entry.paidDate = wasPaid ? '' : today();
    store.save();
    render();
  },
  'exp-paid': (id) => {
    const entry = store.data.entries.find((e) => e.id === id && e.type === 'exp' && e.status === 'open');
    if (!entry) return;
    delete entry.status;
    entry.paidDate = today();
    store.save();
    render();
  },
  receipt: (id) => {
    const entry = store.data.entries.find((e) => e.id === id && e.type === 'exp');
    if (!entry) return;
    entry.receipt = !entry.receipt;
    store.save();
    render();
  },
  filter: (_id, button) => {
    state.filter = button.dataset.f;
    render();
  },
  'goto-open': () => {
    state.filter = 'open';
    location.hash = 'verkoop';
    if (state.route === 'verkoop') render();
  },
  backup: () => makeBackup(),
  csv: () => exportCsv(),
  'restore-yes': () => {
    const data = state.restore;
    const photos = state.restorePhotos ?? {};
    state.restore = null;
    state.restorePhotos = null;
    data.demo = false;
    adopt(data, photos);
    render();
    toast('Back-up teruggezet');
  },
  'restore-no': () => {
    state.restore = null;
    render();
  },
  wipe: () => {
    state.confirm = 'wipe';
    render();
  },
  'wipe-yes': () => {
    store.wipe();
    clearLink();
    state.bank = null;
    clearPhotos();
    forgetAllPhotos();
    state.held = [];
    state.confirm = null;
    state.edit = null;
    location.hash = 'overzicht';
    render();
  },
  demo: () => {
    adopt(buildDemoData());
    state.year = yearOf(today());
    state.route = 'overzicht';
    location.hash = 'overzicht';
    render();
  },
  'demo-clear': () => {
    state.confirm = 'demo';
    render();
  },
  'demo-yes': () => {
    store.wipe();
    clearPhotos();
    forgetAllPhotos();
    state.confirm = null;
    render();
  },
  'pending-yes': () => {
    const pending = state.pending;
    state.pending = null;
    finish(pending.apply().message);
  },
  'pending-no': () => {
    state.pending = null;
    render();
  },
  'held-yes': () => {
    for (const held of state.held) {
      const item = store.data.recurring.find((r) => r.id === held.id);
      if (item) generateFor(store.data, item, today());
    }
    state.held = [];
    finish('Boekingen aangemaakt');
  },
  'held-no': () => {
    state.held = [];
    render();
  },
  xfilter: (_id, button) => {
    state.expFilter = button.dataset.f;
    render();
  },
  'sheet-add': () => {
    state.sheet = state.sheet === 'add' ? null : 'add';
    render();
  },
  'sheet-more': () => {
    state.sheet = state.sheet === 'more' ? null : 'more';
    render();
  },
  'sheet-close': () => {
    state.sheet = null;
    render();
  },
  'goto-form': (id) => {
    state.sheet = null;
    if (state.route === id) {
      render();
      document.querySelector('#view form.form')?.scrollIntoView?.({ block: 'start' });
    } else {
      location.hash = id;
    }
  },
  rfilter: (_id, button) => {
    state.receiptFilter = button.dataset.f;
    state.receiptEntry = '';
    render();
  },
  'show-rcpt': (id) => {
    state.receiptEntry = id;
    state.receiptFilter = 'all';
    if (state.route === 'bonnen') render();
    else location.hash = 'bonnen';
  },
  'photo-open': (id) => {
    state.lightbox = id;
    render();
  },
  'photo-close': () => {
    state.lightbox = null;
    render();
  },
  rlink: (id, button) => {
    if (linkReceipt(store.data, id, button.dataset.entry)) finish('Bon gekoppeld aan de uitgave');
  },
  runlink: (id) => {
    unlinkReceipt(store.data, id);
    finish('Bon losgekoppeld');
  },
  'corrupt-ok': () => {
    state.corrupt = false;
    render();
  },
};

export function handleClick(event) {
  const button = event.target.closest('[data-act]');
  if (!button) return;
  // A confirmation question belongs to the moment it was asked: any other action cancels it.
  if (!button.dataset.act.startsWith('pending-')) state.pending = null;
  ACTIONS[button.dataset.act]?.(button.dataset.id, button);
}
