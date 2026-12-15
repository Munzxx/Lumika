// The sales overview: ticking sales and the actions on the ticked ones (paid, mail, PDF, CSV, delete).

import { today } from '../core/clock.js';
import { releaseBankLines } from '../domain/bank-lines.js';
import { isInvoice } from '../domain/invoice.js';
import { markPaid, salesByIds, salesCsv } from '../domain/sales-list.js';
import { store } from '../store/instance.js';
import { preloadGoogle } from '../vault/google-auth.js';
import { buildContext } from './context.js';
import { $ } from './dom.js';
import { saveBytes, saveFile } from './files.js';
import { invoicesFile } from './invoices.js';
import { openMail } from './mail.js';
import { removeItem } from './remove.js';
import { render } from './render.js';
import { state } from './state.js';
import { finish } from './submit.js';
import { toast } from './toast.js';
import { selectedIds, selectionBar, visibleSales } from './views/sales.js';

/** Redraws only the bar and the "all" box, so ticking a box keeps the focus and the scroll position. */
function refreshSelection() {
  const ctx = buildContext();
  const list = visibleSales(ctx);
  const bar = $('[data-salesbar]');
  if (bar) bar.innerHTML = selectionBar(ctx, list);
  const chosen = new Set(selectedIds(ctx, list));
  for (const box of document.querySelectorAll('#view input[data-act=sel-toggle]')) {
    box.checked = chosen.has(box.dataset.id);
    box.closest('tr')?.classList.toggle('picked', box.checked);
  }
  const all = $('#view input[data-act=sel-all]');
  if (all) all.checked = list.length > 0 && chosen.size === list.length;
}

/** The ticked sales as stored entries, in list order. */
function chosenSales() {
  const ctx = buildContext();
  const ids = selectedIds(ctx);
  return { ctx, ids, sales: salesByIds(store.data, ids) };
}

export const SALES_ACTIONS = {
  'sel-toggle': (id, box) => {
    const set = new Set(state.selected);
    if (box.checked) set.add(id);
    else set.delete(id);
    state.selected = [...set];
    state.selConfirm = false;
    refreshSelection();
  },
  'sel-all': (_id, box) => {
    state.selected = box.checked ? visibleSales(buildContext()).map((e) => e.id) : [];
    state.selConfirm = false;
    refreshSelection();
  },
  'sel-clear': () => {
    state.selected = [];
    state.selConfirm = false;
    refreshSelection();
  },
  'sel-paid': () => {
    const { sales } = chosenSales();
    const changed = markPaid(sales, today());
    if (changed === 0) {
      toast('Alles wat je koos is al betaald');
      return;
    }
    finish(changed === 1 ? '1 verkoop als betaald gemarkeerd' : `${changed} verkopen als betaald gemarkeerd`);
  },
  'sel-mail': () => {
    const { sales } = chosenSales();
    const ids = sales.filter(isInvoice).map((e) => e.id);
    if (ids.length === 0) return;
    preloadGoogle(); // so the permission pop-up can open at once when the person clicks "Versturen"
    if (openMail(ids)) {
      render();
      document.querySelector('[data-mail=to]')?.focus();
    }
  },
  'sel-pdf': async () => {
    const { sales } = chosenSales();
    const file = invoicesFile(sales.map((e) => e.id));
    if (!file) return;
    const result = await saveBytes(file.name, file.bytes, 'application/pdf');
    if (result === 'failed') toast('PDF opslaan lukte niet in deze weergave');
  },
  'sel-csv': async () => {
    const { ctx, sales } = chosenSales();
    if (sales.length === 0) return;
    const result = await saveFile(`verkopen-${ctx.year}.csv`, salesCsv(sales, { kor: ctx.kor, today: ctx.today }), 'text/csv');
    if (result === 'failed') toast('Exporteren lukte niet in deze weergave');
  },
  'sel-del': () => {
    if (chosenSales().ids.length === 0) return;
    state.selConfirm = true;
    refreshSelection();
  },
  'sel-del-no': () => {
    state.selConfirm = false;
    refreshSelection();
  },
  'sel-del-yes': () => {
    const { sales } = chosenSales();
    for (const sale of sales) {
      releaseBankLines(store.data, sale.id);
      removeItem(store.data, sale.id);
    }
    state.selected = [];
    state.selConfirm = false;
    finish(sales.length === 1 ? 'Verkoop verwijderd' : `${sales.length} verkopen verwijderd`);
  },
};
