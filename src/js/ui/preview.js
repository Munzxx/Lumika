import { SMALL_ASSET_LIMIT_CENTS } from '../constants.js';
import { formatMoney, parseMoney, vatOnNet } from '../core/money.js';
import { invoiceNet, parseQuantity } from '../domain/invoice.js';
import { expenseAmounts } from '../domain/vat.js';
import { store } from '../store/instance.js';
import { $ } from './dom.js';

/** Live preview under the sale and expense forms: btw, total, cost for the profit. */
export function updatePreview(form) {
  const preview = $('.preview', form);
  if (!preview) return;
  const kor = store.data.company.kor;
  if (form.dataset.preview === 'invoice') {
    previewInvoice(form, preview, kor);
    return;
  }
  const data = new FormData(form);
  const raw = String(data.get('amount') ?? '').trim();
  const cents = parseMoney(raw);
  if (raw === '' || Number.isNaN(cents)) {
    preview.textContent = '';
    return;
  }
  const rate = kor ? 0 : Number(data.get('vatRate') || 0);
  if (form.dataset.preview === 'inc') {
    const vat = vatOnNet(cents, rate);
    preview.innerHTML = kor ? `Totaal <b>${formatMoney(cents)}</b>, zonder btw` : `Btw <b>${formatMoney(vat)}</b> · Totaal incl. btw <b>${formatMoney(cents + vat)}</b>`;
    return;
  }
  const pct = Number(data.get('bizPct')) || 100;
  const a = expenseAmounts({ amount: cents, vatRate: rate, bizPct: pct >= 1 && pct <= 100 ? Math.round(pct) : 100 }, false);
  preview.innerHTML = `${kor ? '' : `Btw in dit bedrag <b>${formatMoney(a.vatTotal)}</b> · `}Kosten voor je winst <b>${formatMoney(a.cost)}</b>`;
  const hint = $('[data-asset]', form);
  if (hint) {
    // Under the KOR the btw cannot be deducted, so it is part of what the equipment costs.
    const basis = kor ? cents : a.net;
    hint.textContent = data.get('cat') === 'Apparatuur' && basis >= SMALL_ASSET_LIMIT_CENTS
      ? 'Apparatuur van € 450 of meer per bedrijfsmiddel schrijf je meestal over meerdere jaren af in plaats van in één keer af te trekken. Controleer dit bij de Belastingdienst.'
      : '';
  }
}

/** The total under the invoice form, from the lines that are filled in so far. */
function previewInvoice(form, preview, kor) {
  const lines = [...form.querySelectorAll('[data-line]')]
    .map((row) => ({ qty100: parseQuantity($('[name=line_qty]', row).value), unit: parseMoney($('[name=line_unit]', row).value) }))
    .filter((line) => !Number.isNaN(line.qty100) && !Number.isNaN(line.unit));
  if (lines.length === 0) {
    preview.textContent = '';
    return;
  }
  const net = invoiceNet(lines);
  const rate = kor ? 0 : Number(new FormData(form).get('vatRate') || 0);
  const vat = vatOnNet(net, rate);
  preview.innerHTML = kor ? `Totaal <b>${formatMoney(net)}</b>, zonder btw` : `Excl. btw <b>${formatMoney(net)}</b> · Btw <b>${formatMoney(vat)}</b> · Totaal incl. btw <b>${formatMoney(net + vat)}</b>`;
}

/** Shows only the form fields that belong to the chosen kind (sale or expense) in the recurring form. */
export function syncRecurringKind(form) {
  const kind = $('[name=kind]', form);
  if (!kind) return;
  for (const element of form.querySelectorAll('[data-for]')) element.hidden = element.dataset.for !== kind.value;
}
