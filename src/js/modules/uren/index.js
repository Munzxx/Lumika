// Module "Uren": hour registration. Hours are stored in hundredths of an hour (150 = 1,5 uur).

import { MAX_TEXT } from '../../constants.js';
import { findById, upsert } from '../../core/collections.js';
import { newId } from '../../core/ids.js';
import { nowMs } from '../../core/clock.js';
import { esc } from '../../core/escape.js';
import { formatDate, isValidIso, yearOf } from '../../core/dates.js';
import { formatNumber } from '../../core/format.js';
import { parseMoney, sumOf } from '../../core/money.js';
import { csvQuantity, csvText } from '../../domain/csv.js';
import { acts, dateField, emptyRow, findEdit, formActions, head, opt, selectField, textField } from '../../ui/components/html.js';

export const ACTIVITIES = ['Inkoop', 'Klantcontact', 'Administratie', 'Marketing', 'Onderhoud', 'Cursus of leren', 'Overig'];
const MAX_HOURS_PER_DAY_X100 = 2400;

const hoursOf = (ctx) => ctx.data.moduleData.uren.hours;
const byDateDesc = (a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : b.createdAt - a.createdAt);

export const uren = {
  id: 'uren',
  label: 'Uren',
  description: 'Registreer de tijd die je aan je onderneming besteedt.',
  nav: { id: 'uren', label: 'Uren' },
  submitKinds: ['hrs'],

  defaultData: () => ({ hours: [] }),

  validateData(slice, r, path) {
    const source = r.object(slice, path);
    return {
      hours: r.array(source.hours, `${path}.hours`).map((item, i) => {
        const p = `${path}.hours[${i}]`;
        const h = r.object(item, p);
        return {
          id: r.id(h.id, `${p}.id`),
          date: r.date(h.date, `${p}.date`),
          hours100: r.int(h.hours100, `${p}.hours100`, { min: 1, max: MAX_HOURS_PER_DAY_X100 }),
          act: r.string(h.act, `${p}.act`, MAX_TEXT.short) || 'Overig',
          note: r.string(h.note, `${p}.note`, MAX_TEXT.note),
          createdAt: r.timestamp(h.createdAt, `${p}.createdAt`),
        };
      }),
    };
  },

  collections: (data) => [data.moduleData.uren.hours],
  dates: (data) => data.moduleData.uren.hours.map((h) => h.date),

  view(ctx) {
    const rows = hoursOf(ctx).filter((h) => yearOf(h.date) === ctx.year).sort(byDateDesc);
    const edit = findEdit(ctx, hoursOf(ctx));
    const v = edit ?? { date: ctx.today, hours100: undefined, act: 'Overig', note: '' };
    const total = sumOf(rows, (h) => h.hours100);
    const form = `<form class="form" data-form="hrs" novalidate>${dateField('Datum', 'date', v.date)}
      <label class="f"><span>Uren</span><input name="hours" inputmode="decimal" placeholder="1,5" value="${v.hours100 === undefined ? '' : esc(String(v.hours100 / 100).replace('.', ','))}" autocomplete="off"></label>
      ${selectField('Activiteit', 'act', opt(ACTIVITIES.map((a) => [a, a]), v.act))}
      ${textField('Opmerking', 'note', v.note, { span2: true })}${formActions(ctx, 'Toevoegen')}</form>`;
    const body = rows.length
      ? rows
          .map(
            (h) =>
              `<tr><td class="d">${formatDate(h.date)}</td><td>${esc(h.act)}</td><td class="d">${esc(h.note)}</td><td class="n">${formatNumber(h.hours100 / 100)}</td><td class="act">${acts(ctx, h.id)}</td></tr>`,
          )
          .join('')
      : emptyRow(5, `Nog geen uren in ${ctx.year}.`);
    return `${head(ctx, 'Uren', true)}<p class="lead">Houd bij hoeveel tijd je aan je onderneming besteedt. Een urenregistratie kan nodig zijn als je een ondernemersaftrek wilt gebruiken.</p>${form}
      <div class="sumline"><span>Totaal ${ctx.year} <b>${formatNumber(total / 100)} uur</b></span></div>
      <div class="tablewrap"><table><thead><tr><th>Datum</th><th>Activiteit</th><th>Opmerking</th><th class="n">Uren</th><th></th></tr></thead><tbody>${body}</tbody></table></div>`;
  },

  handleSubmit(kind, form, ctx) {
    const date = form.get('date');
    const hours100 = parseMoney(form.get('hours'));
    if (!isValidIso(date)) return { error: 'Kies een datum.' };
    if (Number.isNaN(hours100) || hours100 <= 0 || hours100 > MAX_HOURS_PER_DAY_X100) {
      return { error: 'Vul de uren in tussen 0 en 24, bijvoorbeeld 1,5.' };
    }
    const list = hoursOf(ctx);
    const old = ctx.state.edit ? findById(list, ctx.state.edit) : undefined;
    const item = {
      id: old?.id ?? newId(),
      date,
      hours100,
      act: form.get('act') || 'Overig',
      note: form.get('note'),
      createdAt: old?.createdAt ?? nowMs(),
    };
    upsert(list, old, item);
    ctx.state.year = yearOf(date);
    return { message: old ? 'Uren gewijzigd' : 'Uren toegevoegd' };
  },

  csvRows(ctx) {
    return hoursOf(ctx)
      .filter((h) => yearOf(h.date) === ctx.year)
      .sort(byDateDesc)
      .reverse()
      .map((h) => [csvText('Uren'), h.date, '', csvText(h.note), '', '', '', '', '', '', csvText(h.act), '', '', csvQuantity(h.hours100), '']);
  },
};
