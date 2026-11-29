// Extra form fields that enabled modules add to the sale and expense forms.

import { esc } from '../../core/escape.js';
import { parseMoney } from '../../core/money.js';
import { extraFieldsFor } from '../../modules/registry.js';
import { moneyField, opt } from './html.js';

export function extraHtml(ctx, kind, x, prefix) {
  return extraFieldsFor(ctx.data, kind)
    .map((field) => {
      const raw = x?.[field.key];
      if (field.type === 'select') {
        const value = raw ?? field.def ?? '';
        const blank = field.blank ? '<option value="">—</option>' : '';
        return `<label class="f"><span>${esc(field.label)}</span><select name="${prefix}${field.key}">${blank}${opt(field.options(ctx), value)}</select></label>`;
      }
      return moneyField(esc(field.label), `${prefix}${field.key}`, typeof raw === 'number' && raw > 0 ? raw : undefined);
    })
    .join('');
}

/** Reads the extra fields from a form. Returns {x} or {error}. */
export function readExtras(ctx, kind, form, prefix) {
  const x = {};
  for (const field of extraFieldsFor(ctx.data, kind)) {
    const raw = form.get(`${prefix}${field.key}`);
    if (field.type === 'money') {
      if (raw === '') {
        x[field.key] = 0;
        continue;
      }
      const cents = parseMoney(raw);
      if (Number.isNaN(cents) || cents < 0) return { error: `Vul bij ${field.label} een bedrag van 0 of meer in, of laat het leeg.` };
      x[field.key] = cents;
    } else {
      x[field.key] = raw;
    }
  }
  return { x };
}
