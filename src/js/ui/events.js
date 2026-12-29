import { handleClick, readRestoreFile } from './actions.js';
import { onWidgetToggle } from './dashboard.js';
import { onAiField } from './ai.js';
import { handleImportChange, readImportFiles } from './importer.js';
import { fillCustomer } from './invoices.js';
import { chooseLogo } from './logo.js';
import { onMailField } from './mail.js';
import { rememberTemplateField } from './settings.js';
import { addPhotos } from './receipts.js';
import { chooseNewReceipt, onTxDraft, onTxField, onTxSale } from './transactions.js';
import { updatePreview, syncRecurringKind } from './preview.js';
import { render } from './render.js';
import { route } from './router.js';
import { state } from './state.js';
import { handleSubmit } from './submit.js';

/** Attaches the page-wide event handlers once. Everything uses event delegation. */
export function registerEvents() {
  document.addEventListener('click', handleClick);
  document.addEventListener('submit', (event) => {
    const form = event.target.closest('form[data-form]');
    if (!form) return;
    event.preventDefault();
    handleSubmit(form);
  });
  document.addEventListener('focusin', (event) => {
    if (event.target.matches?.('[data-tpl]')) rememberTemplateField(event.target);
  });
  document.addEventListener('input', (event) => {
    const target = event.target;
    if (target.matches?.('input[data-tx]')) {
      if (target.type === 'search' || target.type === 'text') onTxField(target, true);
      return;
    }
    if (target.matches?.('[data-mail]')) {
      onMailField(target);
      return;
    }
    if (target.matches?.('[data-draft]')) onTxDraft(target);
    const form = target.closest('form[data-preview]');
    if (form) updatePreview(form);
  });
  // Close a drop-down menu when the person clicks anywhere outside it.
  document.addEventListener('click', (event) => {
    for (const menu of document.querySelectorAll('details.dd[open]')) {
      if (!menu.contains(event.target)) menu.removeAttribute('open');
    }
  });
  document.addEventListener('change', (event) => {
    const target = event.target;
    if (target.matches('[data-ai]')) {
      onAiField(target);
      return;
    }
    if (target.matches('[data-yr]')) {
      state.year = Number(target.value);
      state.selected = [];
      state.selConfirm = false;
      state.report.sel = -1;
      state.edit = null;
      state.confirm = null;
      render();
      return;
    }
    if (target.matches('form[data-form=invoice] [name=party]')) {
      fillCustomer(target.form);
      return;
    }
    if (target.matches('form[data-form=rec] [name=kind]')) {
      syncRecurringKind(target.form);
      return;
    }
    if (target.matches('input[data-file=restore]') && target.files?.[0]) {
      readRestoreFile(target.files[0]);
      target.value = '';
      return;
    }
    if (target.matches('input[data-file=logo]')) {
      if (target.files?.[0]) chooseLogo(target.files[0]);
      target.value = '';
      return;
    }
    if (target.matches('input[data-file=receipt]')) {
      state.sheet = null;
      if (target.files?.length) {
        const forWindow = target.dataset.txPhoto !== undefined;
        addPhotos([...target.files], target.dataset.for ?? '').then((ids) => {
          if (forWindow) chooseNewReceipt(ids);
        });
      }
      target.value = '';
      return;
    }
    if (target.matches('[data-tx]')) {
      if (target.tagName === 'SELECT' || target.type === 'date') onTxField(target, false);
      return; // typed text was handled while typing; redrawing on blur could swallow a click
    }
    if (target.matches('input[data-widget-toggle]')) {
      onWidgetToggle(target);
      return;
    }
    if (target.matches('input[data-tx-sale]')) {
      onTxSale(target);
      return;
    }
    if (target.matches('[data-draft]')) onTxDraft(target);
    if (target.matches('input[data-file=import]')) {
      if (target.files?.length) readImportFiles([...target.files]);
      target.value = '';
      return;
    }
    if (target.dataset?.imp) {
      handleImportChange(target);
      return;
    }
    const form = target.closest?.('form[data-preview]');
    if (form) updatePreview(form);
  });
  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    if (state.lightbox) {
      state.lightbox = null;
      render();
    } else if (state.tx.modal) {
      state.tx.modal = null;
      render();
    } else if (state.mail && !state.mail.busy) {
      state.mail = null;
      render();
    } else {
      for (const menu of document.querySelectorAll('details.dd[open]')) menu.removeAttribute('open');
    }
  });
  window.addEventListener('hashchange', route);
}
