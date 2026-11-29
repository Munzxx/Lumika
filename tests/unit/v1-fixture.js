// A small data set in the old version 1 format (floating point euros, hours and trips among the entries).
export function v1Fixture() {
  return {
    v: 1,
    setup: true,
    demo: false,
    company: { name: 'Oud Bedrijf', kvk: '', btw: '', kor: false, payDays: 14, autoNumber: true, reservePct: 10, lastBackup: 0, modules: { uren: true, webshop: true, verhuur: true, transport: true } },
    contacts: [{ id: 'c1', name: 'Klant', type: 'klant', kvk: '', btw: '', email: '', note: '' }],
    entries: [
      { id: 'e1', type: 'inc', date: '2026-03-01', party: 'Klant', desc: 'Werk', amount: 450.5, vatRate: 21, status: 'open', due: '2026-03-15', number: '2026-0001', createdAt: 1, x: { region: 'EU', fee: 1.25 } },
      { id: 'e2', type: 'exp', date: '2026-03-02', party: 'Shop', desc: 'Doos', amount: 19.99, vatRate: 21, cat: 'Overig', bizPct: 50, receipt: true, createdAt: 2, x: {} },
    ],
    recurring: [
      { id: 'rc1', kind: 'exp', party: 'Shop', desc: 'Abonnement', amount: 36, vatRate: 21, cat: 'Overig', bizPct: 100, every: 'month', start: '2026-01-10', end: '', x: {}, k: 2, last: '2026-02-10' },
    ],
    rentals: [],
    vehicles: [],
  };
}
