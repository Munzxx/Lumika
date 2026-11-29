import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { allModules, categoriesFor, enabledModules, extraCostsOf, extraFieldsFor, registerModule } from '../../src/js/modules/registry.js';
import { BASE_CATEGORIES } from '../../src/js/constants.js';
import { transport, vehicleStats } from '../../src/js/modules/transport/index.js';
import { uren } from '../../src/js/modules/uren/index.js';
import { verhuur } from '../../src/js/modules/verhuur/index.js';
import { previewRental, rentalRecurringId, rentalStats, syncRental } from '../../src/js/modules/verhuur/rentals.js';
import { dataWith, expense, fakeForm, sale } from './helpers.js';

const ctxFor = (data, extra = {}) => ({ data, state: { edit: null, year: 2026 }, year: 2026, today: '2026-11-08', kor: false, ...extra });
const enableAll = (data) => {
  for (const key of Object.keys(data.company.modules)) data.company.modules[key] = true;
  return data;
};

describe('registry', () => {
  test('the four modules are registered in menu order', () => assert.deepEqual(allModules().map((m) => m.id), ['uren', 'webshop', 'verhuur', 'transport']));
  test('registering twice or without a label fails', () => {
    assert.throws(() => registerModule({ id: 'uren', label: 'x', description: 'y' }));
    assert.throws(() => registerModule({ id: 'nieuw', description: 'y' }));
  });
  test('only enabled modules count', () => {
    const data = dataWith();
    assert.equal(enabledModules(data).length, 0);
    data.company.modules.transport = true;
    assert.deepEqual(enabledModules(data).map((m) => m.id), ['transport']);
  });
  test('categories grow with modules and "Overig" stays last', () => {
    const data = enableAll(dataWith());
    const list = categoriesFor(data, BASE_CATEGORIES);
    assert.equal(list.at(-1), 'Overig');
    assert.ok(list.includes('Brandstof') && list.includes('Advertenties') && list.includes('OZB en heffingen'));
    assert.equal(new Set(list).size, list.length);
    assert.deepEqual(categoriesFor(dataWith(), BASE_CATEGORIES), BASE_CATEGORIES);
  });
  test('form fields follow the enabled modules', () => {
    const data = dataWith();
    assert.equal(extraFieldsFor(data, 'inc').length, 0);
    enableAll(data);
    assert.deepEqual(extraFieldsFor(data, 'inc').map((f) => f.key), ['region', 'fee', 'vehicle']);
    assert.deepEqual(extraFieldsFor(data, 'exp').map((f) => f.key), ['vehicle']);
  });
  test('transaction fees are only a cost while the webshop module is on', () => {
    const entry = sale({ x: { fee: 250 } });
    const data = dataWith();
    assert.deepEqual(extraCostsOf(data, entry), []);
    data.company.modules.webshop = true;
    assert.deepEqual(extraCostsOf(data, entry), [{ cat: 'Transactiekosten', amount: 250 }]);
  });
});

describe('uren', () => {
  const submit = (values, data = dataWith()) => ({ data, result: uren.handleSubmit('hrs', fakeForm(values), ctxFor(data)) });

  test('stores hours in hundredths', () => {
    const { data, result } = submit({ date: '2026-03-01', hours: '1,5', act: 'Marketing', note: 'x' });
    assert.equal(result.message, 'Uren toegevoegd');
    assert.equal(data.moduleData.uren.hours[0].hours100, 150);
  });
  test('refuses zero, more than 24 hours, text and a missing date', () => {
    for (const hours of ['0', '24,01', 'veel', '-1', '']) assert.ok(submit({ date: '2026-03-01', hours }).result.error, hours);
    assert.ok(submit({ date: '', hours: '1' }).result.error);
  });
  test('an hour value is sorted by date in the csv', () => {
    const data = dataWith();
    const ctx = ctxFor(data);
    uren.handleSubmit('hrs', fakeForm({ date: '2026-03-02', hours: '2', act: 'Overig' }), ctx);
    uren.handleSubmit('hrs', fakeForm({ date: '2026-03-01', hours: '1,25', act: 'Overig' }), ctx);
    const rows = uren.csvRows(ctx);
    assert.deepEqual(rows.map((r) => r[1]), ['2026-03-01', '2026-03-02']);
    assert.equal(rows[0][13], '1,25');
    assert.equal(rows[0].length, 15);
  });
});

describe('transport', () => {
  test('result and cost per kilometre per vehicle', () => {
    const data = enableAll(dataWith());
    data.moduleData.transport.vehicles.push({ id: 'v1', name: 'Bus', plate: '' });
    data.moduleData.transport.trips.push({ id: 't1', date: '2026-02-01', vehicle: 'v1', from: '', to: '', km100: 20000, party: '', note: '', createdAt: 0 });
    data.entries.push(sale({ amount: 500_00, x: { vehicle: 'v1' } }), expense({ amount: 121_00, x: { vehicle: 'v1' } }), sale({ amount: 999_00 }));
    const s = vehicleStats(data, data.moduleData.transport.vehicles[0], 2026, false);
    assert.deepEqual(s, { turnover: 500_00, costs: 100_00, km100: 20000, result: 400_00, perKm: 50 });
  });
  test('no kilometres means no cost per kilometre', () => {
    const data = enableAll(dataWith());
    const v = { id: 'v1', name: 'Bus', plate: '' };
    assert.equal(vehicleStats(data, v, 2026, false).perKm, 0);
  });
  test('a trip needs a date and kilometres', () => {
    const data = dataWith();
    const ctx = ctxFor(data);
    assert.ok(transport.handleSubmit('trip', fakeForm({ date: '2026-01-01', km: '0' }), ctx).error);
    assert.ok(transport.handleSubmit('trip', fakeForm({ date: '', km: '10' }), ctx).error);
    const ok = transport.handleSubmit('trip', fakeForm({ date: '2026-01-01', km: '12,5', party: 'Nieuwe klant' }), ctx);
    assert.equal(ok.message, 'Rit toegevoegd');
    assert.equal(data.moduleData.transport.trips[0].km100, 1250);
    assert.equal(data.contacts[0].name, 'Nieuwe klant');
  });
  test('a vehicle needs a name', () => assert.ok(transport.handleSubmit('vehicle', fakeForm({ name: '' }), ctxFor(dataWith())).error));
});

describe('verhuur', () => {
  const values = (over = {}) => ({ name: 'Loods A', tenant: 'Huurder BV', rent: '1.850,00', vatRate: '21', deposit: '', start: '2026-09-01', end: '', ...over });

  test('a new rental creates its recurring invoice and the due invoices', () => {
    const data = dataWith();
    const result = verhuur.handleSubmit('rental', fakeForm(values()), ctxFor(data));
    assert.equal(result.message, 'Object toegevoegd, facturen zijn aangemaakt');
    const [rental] = data.moduleData.verhuur.rentals;
    assert.equal(rental.rent, 185000);
    const recurring = data.recurring.find((r) => r.id === rentalRecurringId(rental));
    assert.equal(recurring.module, 'verhuur');
    assert.deepEqual(data.entries.map((e) => e.date), ['2026-09-01', '2026-10-01', '2026-11-01']);
    assert.equal(data.entries[0].desc, 'Huur Loods A september 2026');
    assert.equal(data.contacts[0].name, 'Huurder BV');
  });
  test('more than 12 invoices need a confirmation and nothing is saved before it', () => {
    const data = dataWith();
    const result = verhuur.handleSubmit('rental', fakeForm(values({ start: '2025-01-01' })), ctxFor(data));
    assert.ok(result.confirm);
    assert.match(result.confirm.message, /23 huurfacturen/);
    assert.equal(data.moduleData.verhuur.rentals.length, 0);
    assert.equal(data.entries.length, 0);
    assert.equal(data.recurring.length, 0);
    assert.equal(result.confirm.apply().message, 'Object toegevoegd, facturen zijn aangemaakt');
    assert.equal(data.entries.length, 23);
    assert.equal(data.moduleData.verhuur.rentals.length, 1);
  });
  test('exactly 12 invoices need no confirmation', () => {
    const data = dataWith();
    const result = verhuur.handleSubmit('rental', fakeForm(values({ start: '2025-12-01' })), ctxFor(data));
    assert.ok(result.message);
    assert.equal(data.entries.length, 12);
  });
  test('more than 240 invoices are refused', () => {
    const result = verhuur.handleSubmit('rental', fakeForm(values({ start: '2000-01-01' })), ctxFor(dataWith()));
    assert.match(result.error, /meer dan 240/);
  });
  test('validation messages', () => {
    const run = (over) => verhuur.handleSubmit('rental', fakeForm(values(over)), ctxFor(dataWith())).error;
    assert.ok(run({ name: '' }));
    assert.ok(run({ rent: '0' }));
    assert.ok(run({ rent: 'veel' }));
    assert.ok(run({ deposit: 'x' }));
    assert.ok(run({ start: '' }));
    assert.ok(run({ end: '2026-01-01' }));
  });
  test('editing without moving the start date does not duplicate invoices', () => {
    const data = dataWith();
    const ctx = ctxFor(data);
    verhuur.handleSubmit('rental', fakeForm(values()), ctx);
    const rental = data.moduleData.verhuur.rentals[0];
    ctx.state.edit = rental.id;
    verhuur.handleSubmit('rental', fakeForm(values({ tenant: 'Andere BV' })), ctx);
    assert.equal(data.entries.length, 3);
    assert.equal(data.moduleData.verhuur.rentals[0].tenant, 'Andere BV');
    assert.equal(data.recurring[0].party, 'Andere BV');
  });
  test('deleting a rental removes the recurring invoice but keeps booked invoices', () => {
    const data = dataWith();
    verhuur.handleSubmit('rental', fakeForm(values()), ctxFor(data));
    const [rental] = data.moduleData.verhuur.rentals;
    verhuur.onRemove(rental.id, data);
    assert.equal(data.recurring.length, 0);
    assert.equal(data.entries.length, 3);
  });
  test('statistics use btw-inclusive amounts', () => {
    const data = dataWith();
    verhuur.handleSubmit('rental', fakeForm(values()), ctxFor(data));
    const [rental] = data.moduleData.verhuur.rentals;
    data.entries[0].status = 'paid';
    const s = rentalStats(data, rental, 2026, false);
    assert.deepEqual(s, { count: 3, billed: 3 * 223850, paid: 223850, open: 2 * 223850 });
    assert.equal(rentalStats(data, rental, 2026, true).billed, 3 * 185000);
  });
  test('previewRental does not change data', () => {
    const data = dataWith();
    const rental = { id: 'r9', name: 'X', tenant: '', rent: 100, vatRate: 0, deposit: 0, start: '2026-01-01', end: '' };
    assert.equal(previewRental(data, rental, '2026-11-08').count, 11);
    assert.equal(data.recurring.length, 0);
    syncRental(data, rental);
    assert.equal(data.recurring.length, 1);
  });
});
