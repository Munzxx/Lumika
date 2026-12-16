import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { DataError } from '../../src/js/store/readers.js';
import { defaultData, migrate, parseData } from '../../src/js/store/schema.js';
import { dataWith, expense, sale } from './helpers.js';

/** A small version 1 database: floating point euros, hours/trips inside entries, rentals and vehicles at the top. */
const v1 = () => ({
  v: 1,
  setup: true,
  demo: false,
  company: {
    name: 'Oud Bedrijf',
    kvk: '',
    btw: '',
    kor: false,
    payDays: 14,
    autoNumber: true,
    reservePct: 20,
    lastBackup: 0,
    modules: { uren: true, webshop: true, verhuur: true, transport: true },
  },
  contacts: [{ id: 'c1', name: 'Klant A', type: 'klant', kvk: '', btw: '', email: '', note: '' }],
  entries: [
    { id: 'e1', type: 'inc', date: '2026-03-10', party: 'Klant A', desc: 'Werk', amount: 49.95, vatRate: 21, status: 'paid', paidDate: '2026-03-12', due: '2026-03-24', number: '2026-0001', createdAt: 5, x: { region: 'EU', fee: 1.15 } },
    { id: 'e2', type: 'exp', date: '2026-03-11', party: 'Shop', desc: 'Doos', amount: 12.1, vatRate: 21, cat: 'Overig', bizPct: 50, receipt: true, createdAt: 6, x: { vehicle: 'v1' } },
    { id: 'e3', type: 'hrs', date: '2026-03-12', hours: 1.5, act: 'Marketing', note: 'x', createdAt: 7 },
    { id: 'e4', type: 'trip', date: '2026-03-13', vehicle: 'v1', from: 'A', to: 'B', km: 120.5, party: 'Klant A', note: '', createdAt: 8 },
  ],
  recurring: [{ id: 'rc1', kind: 'exp', party: 'Shopify', desc: 'Abo', amount: 36, vatRate: 21, cat: 'Overig', bizPct: 100, every: 'month', start: '2026-01-10', end: '', x: {}, k: 2, last: '2026-02-10' }],
  rentals: [{ id: 'r1', name: 'Loods A', tenant: 'Klant A', rent: 1850, vatRate: 21, deposit: 5550, start: '2026-01-01', end: '', note: '' }],
  vehicles: [{ id: 'v1', name: 'Bus', plate: '12-AB-3' }],
});

describe('migration from version 1', () => {
  const data = parseData(v1());

  test('money becomes whole cents', () => {
    assert.equal(data.entries[0].amount, 4995);
    assert.equal(data.entries[0].x.fee, 115);
    assert.equal(data.entries[1].amount, 1210);
    assert.equal(data.recurring[0].amount, 3600);
    assert.equal(data.moduleData.verhuur.rentals[0].rent, 185000);
    assert.equal(data.moduleData.verhuur.rentals[0].deposit, 555000);
  });
  test('floating point artefacts do not leak into cents', () => {
    const raw = v1();
    raw.entries[0].amount = 0.1 + 0.2; // 0.30000000000000004
    assert.equal(parseData(raw).entries[0].amount, 30);
  });
  test('hours and trips move to their modules, in hundredths', () => {
    assert.equal(data.entries.length, 2);
    assert.deepEqual(data.moduleData.uren.hours, [{ id: 'e3', date: '2026-03-12', hours100: 150, act: 'Marketing', note: 'x', createdAt: 7 }]);
    assert.equal(data.moduleData.transport.trips[0].km100, 12050);
    assert.equal(data.moduleData.transport.vehicles[0].name, 'Bus');
  });
  test('other settings and the recurring state survive', () => {
    assert.equal(data.company.reservePct, 20);
    assert.equal(data.company.modules.verhuur, true);
    assert.equal(data.recurring[0].k, 2);
    assert.equal(data.recurring[0].last, '2026-02-10');
    assert.equal(data.schemaVersion, 10);
  });
  test('an unknown entry type is refused instead of dropped', () => {
    const raw = v1();
    raw.entries.push({ id: 'z', type: 'other' });
    assert.throws(() => parseData(raw), DataError);
  });
});

describe('versions', () => {
  test('current data passes through', () => {
    const current = dataWith({ entries: [sale(), expense()] });
    assert.deepEqual(parseData(JSON.parse(JSON.stringify(current))), current);
  });
  test('default data is valid', () => assert.deepEqual(parseData(defaultData()), defaultData()));
  test('data from a newer version is refused with a clear message', () => {
    assert.throws(() => migrate({ schemaVersion: 11 }), /nieuwere versie/);
  });
  test('data without a version is refused', () => assert.throws(() => migrate({ entries: [] }), DataError));
  test('non-objects are refused', () => {
    for (const value of [null, 5, 'tekst', []]) assert.throws(() => parseData(value), DataError);
  });
});

describe('validation', () => {
  const mutate = (change) => {
    const data = JSON.parse(JSON.stringify(dataWith({ entries: [sale(), expense()], contacts: [{ id: 'k1', name: 'K', type: 'klant', kvk: '', btw: '', email: '', note: '' }] })));
    change(data);
    return data;
  };
  const refused = [
    ['a fractional amount', (d) => (d.entries[0].amount = 10.5)],
    ['an amount as text', (d) => (d.entries[0].amount = '100')],
    ['an impossible date', (d) => (d.entries[0].date = '2026-02-30')],
    ['a vat rate that does not exist', (d) => (d.entries[0].vatRate = 19)],
    ['markup in an id', (d) => (d.entries[0].id = '"><img src=x onerror=alert(1)>')],
    ['a missing id', (d) => delete d.entries[0].id],
    ['a very long description', (d) => (d.entries[0].desc = 'x'.repeat(301))],
    ['a business share of 0%', (d) => (d.entries[1].bizPct = 0)],
    ['a business share above 100%', (d) => (d.entries[1].bizPct = 101)],
    ['an unknown status', (d) => (d.entries[0].status = 'betaald')],
    ['an unknown contact type', (d) => (d.contacts[0].type = 'vriend')],
    ['an empty contact name', (d) => (d.contacts[0].name = '')],
    ['a negative payment term', (d) => (d.company.payDays = -1)],
    ['a payment term above 365', (d) => (d.company.payDays = 366)],
    ['entries that are not a list', (d) => (d.entries = {})],
    ['a wrong type for kor', (d) => (d.company.kor = 'ja')],
    ['an amount beyond the safe range', (d) => (d.entries[0].amount = 1e15)],
    ['a duplicate id', (d) => (d.entries[1].id = d.entries[0].id)],
    ['an id shared across collections', (d) => (d.contacts[0].id = d.entries[0].id)],
    ['extras with a nested object', (d) => (d.entries[0].x = { a: { b: 1 } })],
    ['extras with a bad key', (d) => (d.entries[0].x = { 'a b': 'x' })],
    ['an invalid recurring schedule', (d) => d.recurring.push({ id: 'rr', kind: 'exp', amount: 1, vatRate: 21, every: 'week', start: '2026-01-01' })],
  ];
  for (const [label, change] of refused) {
    test(`refuses ${label}`, () => assert.throws(() => parseData(mutate(change)), DataError));
  }

  test('error messages name the field', () => {
    assert.throws(() => parseData(mutate((d) => (d.entries[0].amount = 1.5))), /entries\[0\]\.amount/);
  });
  test('unknown top-level and entry fields are dropped', () => {
    const clean = parseData(mutate((d) => {
      d.evil = 'x';
      d.entries[0].extra = 'y';
    }));
    assert.equal('evil' in clean, false);
    assert.equal('extra' in clean.entries[0], false);
  });
  test('module data is validated too', () => {
    const bad = mutate((d) => (d.moduleData.uren.hours = [{ id: 'h', date: '2026-01-01', hours100: 99999, act: 'x', note: '' }]));
    assert.throws(() => parseData(bad), /hours100/);
  });
  test('negative amounts (credit notes) are allowed', () => {
    const data = parseData(mutate((d) => (d.entries[0].amount = -5000)));
    assert.equal(data.entries[0].amount, -5000);
  });
  test('real millisecond timestamps are accepted (they are larger than any amount)', () => {
    const now = Date.now();
    const data = parseData(mutate((d) => {
      d.entries[0].createdAt = now;
      d.company.lastBackup = now;
      d.moduleData.uren.hours = [{ id: 'h', date: '2026-01-01', hours100: 150, act: 'x', note: '', createdAt: now }];
      d.moduleData.transport.trips = [{ id: 't', date: '2026-01-01', vehicle: '', from: '', to: '', km100: 100, party: '', note: '', createdAt: now }];
    }));
    assert.equal(data.entries[0].createdAt, now);
    assert.equal(data.company.lastBackup, now);
    assert.equal(data.moduleData.transport.trips[0].createdAt, now);
  });
  test('a timestamp must still be a non-negative whole number', () => {
    assert.throws(() => parseData(mutate((d) => (d.entries[0].createdAt = -1))), /createdAt/);
    assert.throws(() => parseData(mutate((d) => (d.company.lastBackup = 1.5))), /lastBackup/);
  });
});

describe('schema 3: private bookings, bank lines, import rules', () => {
  const v2 = () => ({
    schemaVersion: 2,
    setup: true,
    demo: false,
    company: { name: 'Oud', kvk: '', btw: '', kor: true, payDays: 14, autoNumber: true, reservePct: 0, lastBackup: 0, modules: {} },
    contacts: [],
    entries: [sale({ id: 'a1' }), expense({ id: 'a2' })],
    recurring: [],
    moduleData: {},
  });
  const prv = (overrides = {}) => ({ id: 'p1', type: 'prv', date: '2026-11-07', party: '', desc: 'Storting', amount: 1500, dir: 'in', natura: false, createdAt: 1, x: {}, ...overrides });
  const line = (overrides = {}) => ({ id: 'b1', key: 'bank:x:1', date: '2026-11-07', amount: -1, desc: 'Mollie', status: 'neutral', note: 'Verificatie', ...overrides });

  test('version 2 data is migrated without losing anything', () => {
    const data = parseData(v2());
    assert.equal(data.schemaVersion, 10);
    assert.equal(data.entries.length, 2);
    assert.deepEqual(data.bankLines, []);
    assert.deepEqual(data.importRules, []);
    assert.equal(data.company.name, 'Oud');
  });
  test('a private booking is valid, and its amount must be positive', () => {
    const data = parseData({ ...v2(), schemaVersion: 3, entries: [prv(), prv({ id: 'p2', dir: 'out', natura: true })] });
    assert.deepEqual(data.entries.map((e) => [e.type, e.dir, e.natura, e.amount]), [['prv', 'in', false, 1500], ['prv', 'out', true, 1500]]);
    for (const bad of [{ amount: 0 }, { amount: -5 }, { dir: 'sideways' }, { natura: 'yes' }]) {
      assert.throws(() => parseData({ ...v2(), schemaVersion: 3, entries: [prv(bad)] }), DataError, JSON.stringify(bad));
    }
  });
  test('source key, payment reference and the foreign flag survive', () => {
    const entries = [sale({ id: 's1', src: 'shopify:order:#1', ref: 'abc' }), expense({ id: 'e1', src: 'gads:cost:2026-10', foreign: true })];
    const data = parseData({ ...v2(), schemaVersion: 3, entries });
    assert.equal(data.entries[0].src, 'shopify:order:#1');
    assert.equal(data.entries[0].ref, 'abc');
    assert.equal(data.entries[1].foreign, true);
    assert.throws(() => parseData({ ...v2(), schemaVersion: 3, entries: [expense({ foreign: 'ja' })] }), DataError);
    assert.throws(() => parseData({ ...v2(), schemaVersion: 3, entries: [sale({ src: 'x'.repeat(121) })] }), DataError);
  });
  test('bank lines and rules are validated', () => {
    const ok = parseData({ ...v2(), schemaVersion: 3, bankLines: [line()], importRules: [{ id: 'r1', match: 'google', action: 'neutral', cat: '', party: '' }] });
    assert.equal(ok.bankLines[0].status, 'other'); // version 3 'neutral' became 'other'
    assert.equal(ok.importRules[0].cat, 'Overig');
    for (const bad of [{ status: 'done' }, { key: '' }, { amount: 1.5 }, { date: '2026-02-30' }]) {
      assert.throws(() => parseData({ ...v2(), schemaVersion: 3, bankLines: [line(bad)] }), DataError, JSON.stringify(bad));
    }
    assert.throws(() => parseData({ ...v2(), schemaVersion: 3, importRules: [{ id: 'r', match: '', action: 'neutral', cat: '', party: '' }] }), DataError);
    assert.throws(() => parseData({ ...v2(), schemaVersion: 3, importRules: [{ id: 'r', match: 'x', action: 'revenue', cat: '', party: '' }] }), DataError);
  });
  test('ids stay unique across bank lines and entries', () => {
    assert.throws(() => parseData({ ...v2(), schemaVersion: 3, entries: [prv({ id: 'same' })], bankLines: [line({ id: 'same' })] }), DataError);
  });
});

describe('schema 4: receipts', () => {
  const exp = (overrides = {}) => ({ id: 'e1', type: 'exp', date: '2026-11-12', party: 'Winkel', desc: '', amount: 1464, vatRate: 0, cat: 'Overig', bizPct: 100, receipt: false, createdAt: 1, x: {}, ...overrides });
  const receipt = (overrides = {}) => ({ id: 'r1', createdAt: 5, name: 'Bon', party: '', note: '', size: 1234, ...overrides });
  const v3 = (extra = {}) => ({ ...defaultData(), schemaVersion: 3, receipts: undefined, ...extra });

  test('version 3 data is migrated without losing anything', () => {
    const old = v3({ entries: [exp()], bankLines: [{ id: 'b1', key: 'bank:x:1', date: '2026-11-07', amount: -1, desc: 'x', status: 'neutral', note: '' }] });
    delete old.receipts;
    const data = parseData(old);
    assert.equal(data.schemaVersion, 10);
    assert.equal(data.entries.length, 1);
    assert.equal(data.bankLines.length, 1);
    assert.deepEqual(data.receipts, []);
  });
  test('a receipt keeps its facts and is validated', () => {
    const base = { ...defaultData(), entries: [exp()] };
    const ok = parseData({ ...base, receipts: [receipt({ date: '2026-11-12', amount: 1464, party: 'Winkel', entryId: 'e1' })] });
    assert.deepEqual(ok.receipts[0], receipt({ date: '2026-11-12', amount: 1464, party: 'Winkel', entryId: 'e1' }));
    for (const bad of [{ amount: 0 }, { amount: 1.5 }, { date: '12-11-2026' }, { size: -1 }, { id: '' }, { name: 'x'.repeat(200) }]) {
      assert.throws(() => parseData({ ...base, receipts: [receipt(bad)] }), DataError, JSON.stringify(bad));
    }
  });
  test('a receipt of an expense that does not exist is refused', () => {
    assert.throws(() => parseData({ ...defaultData(), receipts: [receipt({ entryId: 'weg' })] }), /bestaat niet/);
  });
  test('a receipt may only belong to an expense, not to a sale', () => {
    const sale = { id: 's1', type: 'inc', date: '2026-11-12', party: 'K', desc: '', amount: 100, vatRate: 0, number: '', status: 'open', paidDate: '', due: '2026-11-12', createdAt: 1, x: {} };
    assert.throws(() => parseData({ ...defaultData(), entries: [sale], receipts: [receipt({ entryId: 's1' })] }), DataError);
  });
  test('ids are unique across receipts and bookings', () => {
    assert.throws(() => parseData({ ...defaultData(), entries: [exp({ id: 'same' })], receipts: [receipt({ id: 'same' })] }), DataError);
  });
});
