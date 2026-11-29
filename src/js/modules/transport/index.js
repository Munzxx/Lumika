// Module "Transport": vehicles and trips. Sales and expenses can be linked to a vehicle.
// Kilometres are stored in hundredths (12050 = 120,5 km).

import { MAX_KM100, MAX_TEXT } from '../../constants.js';
import { nowMs } from '../../core/clock.js';
import { findById, upsert } from '../../core/collections.js';
import { formatDate, isValidIso, yearOf } from '../../core/dates.js';
import { esc } from '../../core/escape.js';
import { formatNumber } from '../../core/format.js';
import { newId } from '../../core/ids.js';
import { formatMoney, parseMoney, roundHalfAway, sumOf } from '../../core/money.js';
import { ensureContact } from '../../domain/contacts.js';
import { csvQuantity, csvText } from '../../domain/csv.js';
import { expenseAmounts, saleAmounts } from '../../domain/vat.js';
import { acts, dateField, emptyRow, findEdit, formActions, head, opt, selectField, textField } from '../../ui/components/html.js';

const vehiclesOf = (data) => data.moduleData.transport.vehicles;
const tripsOf = (data) => data.moduleData.transport.trips;
const vehicleOptions = (ctx) => vehiclesOf(ctx.data).map((v) => [v.id, v.name + (v.plate ? ` (${v.plate})` : '')]);
const byDateDesc = (a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : b.createdAt - a.createdAt);

/** Turnover, costs, kilometres and cost per kilometre (in cents) of one vehicle in a year. */
export function vehicleStats(data, vehicle, year, kor) {
  let turnover = 0;
  let costs = 0;
  for (const entry of data.entries) {
    if (yearOf(entry.date) !== year || entry.x?.vehicle !== vehicle.id) continue;
    if (entry.type === 'inc') turnover += saleAmounts(entry, kor).net;
    else costs += expenseAmounts(entry, kor).cost;
  }
  const km100 = sumOf(tripsOf(data).filter((t) => yearOf(t.date) === year && t.vehicle === vehicle.id), (t) => t.km100);
  return { turnover, costs, km100, result: turnover - costs, perKm: km100 > 0 ? roundHalfAway((costs * 100) / km100) : 0 };
}

const vehicleField = { key: 'vehicle', label: 'Voertuig', type: 'select', blank: true, options: vehicleOptions };

export const transport = {
  id: 'transport',
  label: 'Transport',
  description: 'Voertuigen en ritten. Toont opbrengst, kosten en kosten per kilometer per voertuig.',
  nav: { id: 'transport', label: 'Transport' },
  categories: ['Brandstof', 'Tol en parkeren', 'Onderhoud voertuigen', 'Wegenbelasting en verzekering'],
  fields: { inc: [vehicleField], exp: [vehicleField] },
  submitKinds: ['vehicle', 'trip'],

  defaultData: () => ({ vehicles: [], trips: [] }),

  validateData(slice, r, path) {
    const source = r.object(slice, path);
    return {
      vehicles: r.array(source.vehicles, `${path}.vehicles`).map((item, i) => {
        const p = `${path}.vehicles[${i}]`;
        const v = r.object(item, p);
        return { id: r.id(v.id, `${p}.id`), name: r.string(v.name, `${p}.name`, MAX_TEXT.name), plate: r.string(v.plate, `${p}.plate`, 20) };
      }),
      trips: r.array(source.trips, `${path}.trips`).map((item, i) => {
        const p = `${path}.trips[${i}]`;
        const t = r.object(item, p);
        return {
          id: r.id(t.id, `${p}.id`),
          date: r.date(t.date, `${p}.date`),
          vehicle: r.id(t.vehicle, `${p}.vehicle`, { optional: true }),
          from: r.string(t.from, `${p}.from`, MAX_TEXT.name),
          to: r.string(t.to, `${p}.to`, MAX_TEXT.name),
          km100: r.int(t.km100, `${p}.km100`, { min: 1, max: MAX_KM100 }),
          party: r.string(t.party, `${p}.party`, MAX_TEXT.party),
          note: r.string(t.note, `${p}.note`, MAX_TEXT.note),
          createdAt: r.timestamp(t.createdAt, `${p}.createdAt`),
        };
      }),
    };
  },

  collections: (data) => [vehiclesOf(data), tripsOf(data)],
  dates: (data) => tripsOf(data).map((t) => t.date),

  /** Vehicle name for a sale or expense, shown in lists. */
  saleNotes(entry, ctx) {
    const vehicle = entry.x?.vehicle ? vehiclesOf(ctx.data).find((v) => v.id === entry.x.vehicle) : null;
    return vehicle ? [vehicle.name] : [];
  },

  widget(ctx) {
    const vehicles = vehiclesOf(ctx.data);
    if (!vehicles.length) return '';
    const rows = vehicles
      .map((v) => {
        const s = vehicleStats(ctx.data, v, ctx.year, ctx.kor);
        return `<tr><td>${esc(v.name)}</td><td class="n">${formatNumber(s.km100 / 100)}</td><td class="n">${formatMoney(s.turnover)}</td><td class="n">${formatMoney(s.costs)}</td><td class="n">${s.km100 > 0 ? formatMoney(s.perKm) : '—'}</td></tr>`;
      })
      .join('');
    return `<section class="panel wide"><div class="panel-head"><h3>Transport per voertuig</h3><a class="link" href="#transport">Naar transport</a></div><div class="tablewrap"><table><thead><tr><th>Voertuig</th><th class="n">Km</th><th class="n">Omzet</th><th class="n">Kosten</th><th class="n">Kosten per km</th></tr></thead><tbody>${rows}</tbody></table></div></section>`;
  },

  view(ctx) {
    const { data } = ctx;
    const trips = tripsOf(data).filter((t) => yearOf(t.date) === ctx.year).sort(byDateDesc);
    const editTrip = findEdit(ctx, tripsOf(data));
    const editVehicle = findEdit(ctx, vehiclesOf(data));
    const t = editTrip ?? { date: ctx.today, vehicle: '', from: '', to: '', km100: undefined, party: '', note: '' };
    const vv = editVehicle ?? { name: '', plate: '' };

    const vehicleForm = `<form class="form" data-form="vehicle" novalidate>
      ${textField('Voertuig', 'name', vv.name, { span2: true, placeholder: 'Bijv. Bestelbus' })}
      ${textField('Kenteken', 'plate', vv.plate)}
      <div class="actions"><button class="btn" type="submit">${editVehicle ? 'Opslaan' : 'Voertuig toevoegen'}</button>${editVehicle ? '<button class="btn ghost" type="button" data-act="cancel">Annuleren</button>' : ''}</div><p class="err" role="alert" hidden></p></form>`;

    const vehicleRows = vehiclesOf(data).length
      ? vehiclesOf(data)
          .map((v) => {
            const s = vehicleStats(data, v, ctx.year, ctx.kor);
            return `<tr><td>${esc(v.name)}${v.plate ? `<span class="sub">${esc(v.plate)}</span>` : ''}</td><td class="n">${formatNumber(s.km100 / 100)}</td><td class="n">${formatMoney(s.turnover)}</td><td class="n">${formatMoney(s.costs)}</td><td class="n"><b>${formatMoney(s.result)}</b></td><td class="n">${s.km100 > 0 ? formatMoney(s.perKm) : '—'}</td><td class="act">${acts(ctx, v.id)}</td></tr>`;
          })
          .join('')
      : emptyRow(7, 'Nog geen voertuigen. Voeg hierboven je eerste voertuig toe.');

    const tripForm = `<form class="form" data-form="trip" novalidate>
      ${dateField('Datum', 'date', t.date)}
      ${selectField('Voertuig', 'vehicle', `<option value="">—</option>${opt(vehicleOptions(ctx), t.vehicle)}`)}
      ${textField('Van', 'from', t.from)}${textField('Naar', 'to', t.to)}
      <label class="f"><span>Kilometers</span><input name="km" inputmode="decimal" placeholder="0" value="${t.km100 === undefined ? '' : esc(String(t.km100 / 100).replace('.', ','))}" autocomplete="off"></label>
      ${textField('Klant', 'party', t.party, { span2: true, list: 'dl-party' })}
      ${textField('Opmerking', 'note', t.note, { span2: true })}${formActions(ctx, 'Rit toevoegen')}</form>`;

    const tripRows = trips.length
      ? trips
          .map((trip) => {
            const vehicle = vehiclesOf(data).find((v) => v.id === trip.vehicle);
            return `<tr><td class="d">${formatDate(trip.date)}</td><td>${esc(vehicle ? vehicle.name : '—')}</td><td>${esc(trip.from)}${trip.to ? ` → ${esc(trip.to)}` : ''}${trip.note ? `<span class="sub">${esc(trip.note)}</span>` : ''}</td><td class="d">${esc(trip.party)}</td><td class="n">${formatNumber(trip.km100 / 100)}</td><td class="act">${acts(ctx, trip.id)}</td></tr>`;
          })
          .join('')
      : emptyRow(6, `Nog geen ritten in ${ctx.year}.`);

    return `${head(ctx, 'Transport', true)}<p class="lead">Koppel brandstof, tol en onderhoud aan een voertuig via Uitgaven, en omzet via Verkoop. Hier zie je daarna het resultaat per voertuig.</p>
      <h2>Voertuigen</h2>${vehicleForm}
      <div class="tablewrap"><table><thead><tr><th>Voertuig</th><th class="n">Km</th><th class="n">Omzet</th><th class="n">Kosten</th><th class="n">Resultaat</th><th class="n">Kosten per km</th><th></th></tr></thead><tbody>${vehicleRows}</tbody></table></div>
      <h2>Ritten</h2>${tripForm}
      <div class="sumline"><span>Totaal ${ctx.year} <b>${formatNumber(sumOf(trips, (x) => x.km100) / 100)} km</b></span></div>
      <div class="tablewrap"><table><thead><tr><th>Datum</th><th>Voertuig</th><th>Route</th><th>Klant</th><th class="n">Km</th><th></th></tr></thead><tbody>${tripRows}</tbody></table></div>`;
  },

  handleSubmit(kind, form, ctx) {
    const { data } = ctx;
    if (kind === 'vehicle') {
      if (!form.get('name')) return { error: 'Vul de naam van het voertuig in.' };
      const old = ctx.state.edit ? findById(vehiclesOf(data), ctx.state.edit) : undefined;
      upsert(vehiclesOf(data), old, { ...old, id: old?.id ?? newId(), name: form.get('name'), plate: form.get('plate') });
      return { message: old ? 'Voertuig gewijzigd' : 'Voertuig toegevoegd' };
    }
    const km100 = parseMoney(form.get('km'));
    const date = form.get('date');
    if (!isValidIso(date)) return { error: 'Kies een datum.' };
    if (Number.isNaN(km100) || km100 <= 0 || km100 > MAX_KM100) return { error: 'Vul de kilometers in, bijvoorbeeld 120.' };
    const old = ctx.state.edit ? findById(tripsOf(data), ctx.state.edit) : undefined;
    const trip = {
      id: old?.id ?? newId(),
      date,
      vehicle: form.get('vehicle'),
      from: form.get('from'),
      to: form.get('to'),
      km100,
      party: form.get('party'),
      note: form.get('note'),
      createdAt: old?.createdAt ?? nowMs(),
    };
    upsert(tripsOf(data), old, trip);
    ensureContact(data, trip.party, 'klant');
    ctx.state.year = yearOf(date);
    return { message: old ? 'Rit gewijzigd' : 'Rit toegevoegd' };
  },

  csvRows(ctx) {
    return tripsOf(ctx.data)
      .filter((t) => yearOf(t.date) === ctx.year)
      .sort(byDateDesc)
      .reverse()
      .map((t) => [csvText('Rit'), t.date, csvText(t.party), csvText(`${t.from} - ${t.to}`), '', '', '', '', '', '', '', '', '', '', csvQuantity(t.km100)]);
  },
};
