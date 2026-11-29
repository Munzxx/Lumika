// Example data for the "Bekijk met voorbeeldgegevens" button: a fictional transport and rental company.
// The random numbers come from a seeded generator so the example is the same every time.

import { today } from '../core/clock.js';
import { addDays, monthIndexOf, monthName, yearOf } from '../core/dates.js';
import { newId } from '../core/ids.js';
import { nowMs } from '../core/clock.js';
import { autoGenerate } from '../domain/recurring.js';
import { ACTIVITIES } from '../modules/uren/index.js';
import { syncRental } from '../modules/verhuur/rentals.js';
import { defaultData } from '../store/schema.js';

/** Small deterministic random number generator (linear congruential). */
function seededRandom(seed) {
  let s = seed;
  return () => {
    s = (s * 1664525 + 1013904223) % 4294967296;
    return s / 4294967296;
  };
}

const pad = (n) => String(n).padStart(2, '0');
const euros = (n) => n * 100;

export function buildDemoData() {
  const data = defaultData();
  Object.assign(data.company, { name: 'Voorbeeld Vervoer en Verhuur', kor: false });
  for (const id of Object.keys(data.company.modules)) data.company.modules[id] = true;
  data.setup = true;
  data.demo = true;

  const todayDate = today();
  const year = yearOf(todayDate);
  const currentMonth = monthIndexOf(todayDate);
  const currentDay = Number(todayDate.slice(8));
  const stamp = nowMs();
  const random = seededRandom(11);
  const pick = (list) => list[Math.floor(random() * list.length)];
  const day = (month) => {
    let d = 1 + Math.floor(random() * 27);
    if (month === currentMonth) d = Math.min(d, currentDay);
    return `${year}-${pad(month + 1)}-${pad(d)}`;
  };

  const { transport, verhuur, uren } = data.moduleData;
  transport.vehicles.push({ id: 'v1', name: 'Bestelbus', plate: '12-ABC-3' }, { id: 'v2', name: 'Bakwagen', plate: '45-DEF-6' });
  verhuur.rentals.push(
    { id: 'r1', name: 'Loods A, 600 m²', tenant: 'Bouwbedrijf De Vries', rent: euros(1850), vatRate: 21, deposit: euros(5550), start: `${year}-01-01`, end: '', note: '' },
    { id: 'r2', name: 'Loods B, 1.200 m²', tenant: 'Van Dijk Opslag', rent: euros(3200), vatRate: 0, deposit: euros(9600), start: `${year}-03-01`, end: '', note: '' },
  );
  verhuur.rentals.forEach((rental) => syncRental(data, rental));

  const recurring = (over) => ({ cat: 'Overig', bizPct: 100, end: '', x: {}, k: 0, last: '', ...over });
  data.recurring.push(
    recurring({ id: 'rc1', kind: 'exp', party: 'Shopify', desc: 'Abonnement {maand} {jaar}', amount: euros(36), vatRate: 21, cat: 'Software en abonnementen', every: 'month', start: `${year}-01-10` }),
    recurring({ id: 'rc2', kind: 'exp', party: 'Verzekeringsmaatschappij', desc: 'Voertuigverzekering {maand} {jaar}', amount: euros(412), vatRate: 0, cat: 'Wegenbelasting en verzekering', every: 'quarter', start: `${year}-01-01`, x: { vehicle: 'v1' } }),
  );

  const clients = ['Van Dijk Logistiek', 'Groothandel Bakker', 'Kringloop Noord', 'Bouwmaterialen Smit'];
  const addSale = (fields) => data.entries.push({ id: newId(), createdAt: stamp, type: 'inc', vatRate: 21, status: 'open', paidDate: '', due: '', number: '', ...fields });
  const addExpense = (fields) => data.entries.push({ id: newId(), createdAt: stamp, type: 'exp', vatRate: 21, bizPct: 100, ...fields });

  // The order of the random calls below is part of the data: do not reorder.
  for (let m = 0; m <= currentMonth; m++) {
    for (let i = 0; i < 2; i++) {
      const vehicle = i ? 'v2' : 'v1';
      const amount = Math.round(700 + random() * 1700);
      addSale({ date: day(m), party: pick(clients), desc: `Transport ${monthName(m)}`, amount: euros(amount), x: { vehicle } });
    }
    addSale({
      date: day(m),
      party: 'Webshop-klant',
      desc: `Bestellingen ${monthName(m)}`,
      amount: euros(Math.round(60 + random() * 240)),
      x: { region: random() > 0.75 ? 'EU' : 'NL', fee: Math.round(random() * 900) },
    });
    addExpense({ date: day(m), party: 'Tankstation', desc: 'Diesel', amount: euros(Math.round(280 + random() * 260)), cat: 'Brandstof', receipt: true, x: { vehicle: 'v1' } });
    addExpense({ date: day(m), party: 'Tankstation', desc: 'Diesel', amount: euros(Math.round(320 + random() * 300)), cat: 'Brandstof', receipt: random() > 0.2, x: { vehicle: 'v2' } });
    if (random() > 0.5) addExpense({ date: day(m), party: 'Tol en parkeren', desc: 'Tol', amount: euros(Math.round(20 + random() * 70)), cat: 'Tol en parkeren', receipt: true, x: { vehicle: 'v2' } });
    if (m % 3 === 1) addExpense({ date: day(m), party: 'Garage Hoek', desc: 'Onderhoud', amount: euros(Math.round(250 + random() * 500)), cat: 'Onderhoud voertuigen', receipt: true, x: { vehicle: 'v1' } });
    if (m === 4) addExpense({ date: day(m), party: 'Aannemer Veldhuis', desc: 'Dakreparatie loods A', amount: euros(2420), cat: 'Onderhoud en reparaties', receipt: true, x: {} });
    for (let i = 0; i < 3; i++) {
      const date = day(m);
      const to = ['Utrecht', 'Rotterdam', 'Groningen', 'Apeldoorn'][Math.floor(random() * 4)];
      const km = Math.round(60 + random() * 280);
      transport.trips.push({ id: newId(), createdAt: stamp, date, vehicle: i % 2 ? 'v2' : 'v1', from: 'Zwolle', to, km100: km * 100, party: pick(clients), note: '' });
    }
    for (let i = 0; i < 3; i++) {
      const date = day(m);
      const hours = Math.round((1 + random() * 5) * 2) / 2;
      uren.hours.push({ id: newId(), createdAt: stamp, date, hours100: Math.round(hours * 100), act: pick(ACTIVITIES), note: '' });
    }
  }
  autoGenerate(data, todayDate);

  for (const entry of data.entries) {
    if (entry.type !== 'inc') continue;
    if (entry.date < addDays(todayDate, -45)) {
      entry.status = 'paid';
      entry.paidDate = entry.date;
    }
    entry.due = addDays(entry.date, 14);
  }
  // One older invoice stays open so the overview shows an overdue invoice.
  const overdue = data.entries.find((e) => e.type === 'inc' && !e.recurringId && e.date >= addDays(todayDate, -75) && e.date < addDays(todayDate, -40));
  if (overdue) {
    overdue.status = 'open';
    overdue.paidDate = '';
  }
  const sales = data.entries.filter((e) => e.type === 'inc').sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  const sequence = {};
  for (const sale of sales) {
    const y = yearOf(sale.date);
    sequence[y] = (sequence[y] || 0) + 1;
    sale.number = `${y}-${String(sequence[y]).padStart(4, '0')}`;
  }

  const contact = (name, type) => ({ id: newId(), name, type, kvk: '', btw: '', email: '', note: '' });
  data.contacts = [
    ...clients.map((name) => contact(name, 'klant')),
    contact('Bouwbedrijf De Vries', 'klant'),
    contact('Van Dijk Opslag', 'klant'),
    contact('Shopify', 'leverancier'),
    contact('Tankstation', 'leverancier'),
    contact('Garage Hoek', 'leverancier'),
  ];
  return data;
}
