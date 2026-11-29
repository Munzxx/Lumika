// Small HTML builders shared by all views. Every user-supplied value goes through esc().

import { VAT_RATES } from '../../constants.js';
import { esc } from '../../core/escape.js';
import { toInputValue } from '../../core/money.js';
import { limitFor } from '../form.js';

export const opt = (list, selected) =>
  list
    .map(([value, label]) => `<option value="${esc(value)}"${String(value) === String(selected) ? ' selected' : ''}>${esc(label)}</option>`)
    .join('');

export const vatOptions = (selected = 21) => opt(VAT_RATES.map((v) => [v, v === 0 ? '0% of vrijgesteld' : `${v}%`]), selected);

/** Cents for an input field, or an empty string when there is no amount yet. */
export const moneyValue = (cents) => (typeof cents === 'number' ? toInputValue(cents) : '');

export function textField(label, name, value, { span2 = false, placeholder = '', list = '' } = {}) {
  return `<label class="f${span2 ? ' span2' : ''}"><span>${label}</span><input name="${name}" maxlength="${limitFor(name)}"${list ? ` list="${list}"` : ''} value="${esc(value)}"${placeholder ? ` placeholder="${esc(placeholder)}"` : ''} autocomplete="off"></label>`;
}

export function moneyField(label, name, cents, { placeholder = '0,00' } = {}) {
  return `<label class="f"><span>${label}</span><input name="${name}" inputmode="decimal" placeholder="${placeholder}" value="${esc(moneyValue(cents))}" autocomplete="off"></label>`;
}

export const dateField = (label, name, value) => `<label class="f"><span>${label}</span><input type="date" name="${name}" value="${esc(value)}"></label>`;

export const selectField = (label, name, optionsHtml) => `<label class="f"><span>${label}</span><select name="${name}">${optionsHtml}</select></label>`;

export const checkField = (label, name, checked, full = false) =>
  `<label class="f check${full ? ' full' : ''}"><input type="checkbox" name="${name}"${checked ? ' checked' : ''}><span>${label}</span></label>`;

export function yearSelect(ctx) {
  const options = ctx.years.map((y) => `<option value="${y}"${y === ctx.year ? ' selected' : ''}>${y}</option>`).join('');
  return `<label class="sel"><span class="lbl">Jaar</span><select data-yr aria-label="Boekjaar">${options}</select></label>`;
}

export const head = (ctx, title, withYear, extra = '') =>
  `<header class="head"><h1>${title}</h1><div class="tools">${withYear ? yearSelect(ctx) : ''}${extra}</div></header>`;

/** Edit and delete buttons of a table row; the delete asks "Zeker?" first. */
export function acts(ctx, id, extra = '', receipts = 0) {
  if (ctx.state.confirm === id && receipts > 0) {
    return `<span class="muted sm">Zeker? Er hangt ${receipts === 1 ? 'een bon' : `${receipts} bonnen`} aan.</span><button class="link danger" type="button" data-act="del-yes" data-id="${esc(id)}">Verwijder, bewaar de bon</button><button class="link danger" type="button" data-act="del-yes-photos" data-id="${esc(id)}">Verwijder ook de foto</button><button class="link" type="button" data-act="del-no">Nee</button>`;
  }
  if (ctx.state.confirm === id) {
    return `<span class="muted sm">Zeker?</span><button class="link danger" type="button" data-act="del-yes" data-id="${esc(id)}">Ja, verwijder</button><button class="link" type="button" data-act="del-no">Nee</button>`;
  }
  return `${extra}<button class="link" type="button" data-act="edit" data-id="${esc(id)}">Wijzig</button><button class="link danger" type="button" data-act="del" data-id="${esc(id)}">Verwijder</button>`;
}

export const emptyRow = (columns, text) => `<tr class="emptyrow"><td colspan="${columns}">${text}</td></tr>`;

export function formActions(ctx, label) {
  const editing = ctx.state.edit !== null;
  return `<p class="err" role="alert" hidden></p><div class="actions"><button class="btn" type="submit">${editing ? 'Opslaan' : label}</button>${editing ? '<button class="btn ghost" type="button" data-act="cancel">Annuleren</button>' : ''}</div>`;
}

/** The item being edited, when it is in `list` (and has the given type, if any). */
export function findEdit(ctx, list, type) {
  if (ctx.state.edit === null) return null;
  return list.find((item) => item.id === ctx.state.edit && (!type || item.type === type)) ?? null;
}
