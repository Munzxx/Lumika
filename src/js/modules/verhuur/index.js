// Module "Verhuur": rental objects with tenants. Each rental creates a monthly invoice automatically.

import { MAX_TEXT, RECURRING_CONFIRM_THRESHOLD, RECURRING_HARD_LIMIT, VAT_RATES } from '../../constants.js';
import { findById, removeById, upsert } from '../../core/collections.js';
import { formatDate, isValidIso } from '../../core/dates.js';
import { esc } from '../../core/escape.js';
import { newId } from '../../core/ids.js';
import { formatMoney, parseMoney, sumOf } from '../../core/money.js';
import { ensureContact } from '../../domain/contacts.js';
import { generateFor } from '../../domain/recurring.js';
import { acts, dateField, emptyRow, findEdit, formActions, head, moneyField, selectField, textField, vatOptions } from '../../ui/components/html.js';
import { previewRental, rentalRecurringId, rentalStats, syncRental } from './rentals.js';

const rentalsOf = (data) => data.moduleData.verhuur.rentals;

export const verhuur = {
  id: 'verhuur',
  label: 'Verhuur',
  description: 'Verhuurobjecten met huurders. Maakt elke maand automatisch een huurfactuur.',
  nav: { id: 'verhuur', label: 'Verhuur' },
  categories: ['Onderhoud en reparaties', 'OZB en heffingen', 'Verzekering pand'],
  submitKinds: ['rental'],

  defaultData: () => ({ rentals: [] }),

  validateData(slice, r, path) {
    const source = r.object(slice, path);
    return {
      rentals: r.array(source.rentals, `${path}.rentals`).map((item, i) => {
        const p = `${path}.rentals[${i}]`;
        const rt = r.object(item, p);
        return {
          id: r.id(rt.id, `${p}.id`),
          name: r.string(rt.name, `${p}.name`, MAX_TEXT.name),
          tenant: r.string(rt.tenant, `${p}.tenant`, MAX_TEXT.party),
          rent: r.int(rt.rent, `${p}.rent`, { min: 0 }),
          vatRate: r.oneOf(rt.vatRate, `${p}.vatRate`, VAT_RATES),
          deposit: rt.deposit === undefined ? 0 : r.int(rt.deposit, `${p}.deposit`, { min: 0 }),
          start: r.date(rt.start, `${p}.start`),
          end: r.date(rt.end, `${p}.end`, { optional: true }),
          note: r.string(rt.note, `${p}.note`, MAX_TEXT.note),
        };
      }),
    };
  },

  collections: (data) => [rentalsOf(data)],

  /** Deleting a rental also removes its recurring invoice; invoices already booked stay. */
  onRemove(id, data) {
    removeById(data.recurring, rentalRecurringId({ id }));
  },

  widget(ctx) {
    const rentals = rentalsOf(ctx.data);
    if (!rentals.length) return '';
    const stats = rentals.map((rt) => rentalStats(ctx.data, rt, ctx.year, ctx.kor));
    const vacant = rentals.filter((rt) => !rt.tenant).length;
    return `<section class="panel"><div class="panel-head"><h3>Verhuur</h3><a class="link" href="#verhuur">Naar verhuur</a></div>
      <div class="sumline"><span>Objecten <b>${rentals.length}</b></span>${vacant ? `<span>Zonder huurder <b>${vacant}</b></span>` : ''}</div>
      <div class="sumline"><span>Gefactureerd <b>${formatMoney(sumOf(stats, (s) => s.billed))}</b></span><span>Ontvangen <b>${formatMoney(sumOf(stats, (s) => s.paid))}</b></span><span>Openstaand <b>${formatMoney(sumOf(stats, (s) => s.open))}</b></span></div>
      <p class="hint">Bedragen inclusief btw.</p></section>`;
  },

  view(ctx) {
    const rentals = rentalsOf(ctx.data);
    const edit = findEdit(ctx, rentals);
    const v = edit ?? { name: '', tenant: '', rent: undefined, vatRate: 0, deposit: undefined, start: ctx.today, end: '' };
    const form = `<form class="form" data-form="rental" novalidate>
      ${textField('Object', 'name', v.name, { span2: true, placeholder: 'Bijv. Loods A, 600 m²' })}
      ${textField('Huurder', 'tenant', v.tenant, { span2: true, list: 'dl-party' })}
      ${moneyField('Maandhuur excl. btw (€)', 'rent', v.rent)}
      ${selectField('Btw', 'vatRate', vatOptions(v.vatRate))}
      ${moneyField('Borg (€)', 'deposit', v.deposit || undefined)}
      ${dateField('Eerste factuur op', 'start', v.start)}
      ${dateField('Laatste factuur (optioneel)', 'end', v.end)}
      <p class="hint full">Verhuur van bedrijfsruimte is in principe vrijgesteld van btw. Je kunt kiezen voor belaste verhuur, maar dan moet de huurder het pand voor minstens 90% voor btw-belaste prestaties gebruiken (soms geldt 70%). Laat dit nakijken en kies dan het juiste tarief. Lumika maakt elke maand zelf een huurfactuur. Kies voor een lopend contract de eerste maand die je in Lumika wilt boeken.</p>
      ${formActions(ctx, 'Toevoegen')}</form>`;
    const body = rentals.length
      ? rentals
          .map((rt) => {
            const s = rentalStats(ctx.data, rt, ctx.year, ctx.kor);
            return `<tr><td>${esc(rt.name)}<span class="sub">Vanaf ${formatDate(rt.start)}${rt.end ? ` tot ${formatDate(rt.end)}` : ''}</span></td><td>${esc(rt.tenant)}</td><td class="n">${formatMoney(rt.rent)}<span class="sub">${rt.vatRate ? `${rt.vatRate}% btw` : 'zonder btw'}</span></td><td class="n">${rt.deposit ? formatMoney(rt.deposit) : ''}</td><td class="n">${formatMoney(s.billed)}</td><td class="n">${formatMoney(s.paid)}</td><td class="n">${formatMoney(s.open)}</td><td class="act">${acts(ctx, rt.id)}</td></tr>`;
          })
          .join('')
      : emptyRow(8, 'Nog geen verhuurobjecten. Voeg hierboven je eerste object toe.');
    return `${head(ctx, 'Verhuur', true)}<p class="lead">Je verhuurobjecten en wat ze opleveren in ${ctx.year}. Verwijder je een object, dan blijven de facturen staan.</p>${form}
      <div class="tablewrap"><table><thead><tr><th>Object</th><th>Huurder</th><th class="n">Maandhuur</th><th class="n">Borg</th><th class="n">Gefactureerd</th><th class="n">Ontvangen</th><th class="n">Openstaand</th><th></th></tr></thead><tbody>${body}</tbody></table></div>
      <p class="hint">Gefactureerd, ontvangen en openstaand zijn inclusief btw. Markeer een huurfactuur als betaald bij Verkoop. Gegevens over onroerende zaken moet je volgens de Belastingdienst 10 jaar bewaren in plaats van 7.</p>`;
  },

  handleSubmit(kind, form, ctx) {
    const { data } = ctx;
    const rent = parseMoney(form.get('rent'));
    const deposit = form.get('deposit') ? parseMoney(form.get('deposit')) : 0;
    const start = form.get('start');
    const end = form.get('end');
    if (!form.get('name')) return { error: 'Vul de naam van het object in.' };
    if (Number.isNaN(rent) || rent <= 0) return { error: 'Vul de maandhuur in, bijvoorbeeld 1850,00.' };
    if (Number.isNaN(deposit) || deposit < 0) return { error: 'Vul de borg in als bedrag, of laat het leeg.' };
    if (!isValidIso(start)) return { error: 'Kies de datum van de eerste factuur.' };
    if (end && (!isValidIso(end) || end < start)) return { error: 'De laatste factuur ligt niet voor de eerste.' };

    const old = ctx.state.edit ? findById(rentalsOf(data), ctx.state.edit) : undefined;
    const rental = {
      ...old,
      id: old?.id ?? newId(),
      name: form.get('name'),
      tenant: form.get('tenant'),
      rent,
      vatRate: Number(form.get('vatRate') || 0),
      deposit,
      start,
      end,
      note: old?.note ?? '',
    };

    const preview = previewRental(data, rental, ctx.today);
    if (preview.tooMany) {
      return { error: `Dit zou meer dan ${RECURRING_HARD_LIMIT} facturen aanmaken. Kies een latere datum voor de eerste factuur.` };
    }

    const commit = () => {
      upsert(rentalsOf(data), old, rental);
      ensureContact(data, rental.tenant, 'klant');
      syncRental(data, rental);
      const item = findById(data.recurring, rentalRecurringId(rental));
      generateFor(data, item, ctx.today);
      return { message: old ? 'Object gewijzigd' : 'Object toegevoegd, facturen zijn aangemaakt' };
    };

    if (preview.count > RECURRING_CONFIRM_THRESHOLD) {
      return {
        confirm: {
          message: `Dit maakt ${preview.count} huurfacturen aan, van ${formatDate(preview.first)} tot ${formatDate(preview.last)}. Wil je doorgaan?`,
          apply: commit,
        },
      };
    }
    return commit();
  },
};
