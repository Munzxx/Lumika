// Controller of the Moneybird section of the import page. The work is asynchronous (calls to Moneybird), so the form
// handlers start it and return nothing; the page is redrawn when the answer is in.
//
// The token is kept in this module only, in memory: not in the state that is drawn, not in storage, not in the data,
// a backup or an export. It is forgotten as soon as everything is fetched, and with the button "Vergeet token".
// Nothing is booked before the person confirms the list.

import { today } from '../core/clock.js';
import { isValidIso, yearOf } from '../core/dates.js';
import { cleanRelayUrl, createClient, fetchAdministration, listAdministrations, listFinancialAccounts, MoneybirdError } from '../bank/moneybird.js';
import { applyPlan } from '../domain/moneybird/apply.js';
import { buildPlan } from '../domain/moneybird/map.js';
import { loadLink } from '../store/bank-link.js';
import { store } from '../store/instance.js';
import { render } from './render.js';
import { state } from './state.js';

let token = ''; // memory only, see the top of this file

export const moneybirdState = () =>
  (state.moneybird ??= { busy: false, error: '', note: '', step: '', wait: 0, proxy: '', admins: null, accounts: {}, plan: null, administration: '', form: null });

/** An address to show as an example: the Worker that is already used for bunq, if there is one. It is never used without being filled in. */
export const suggestedProxy = () => loadLink()?.proxy || '';

export const hasToken = () => token !== '';

const messageOf = (error) => (error instanceof MoneybirdError ? error.message : 'Er ging iets mis bij het ophalen. Probeer het later opnieuw.');

async function run(task) {
  const mb = moneybirdState();
  mb.busy = true;
  mb.error = '';
  mb.note = '';
  mb.step = '';
  render();
  try {
    await task(mb);
  } catch (error) {
    mb.error = messageOf(error);
    if (error instanceof MoneybirdError && (error.kind === 'auth' || error.kind === 'scope')) token = '';
  } finally {
    mb.busy = false;
    mb.step = '';
    mb.wait = 0;
    render();
  }
}

function clientFor(mb) {
  return createClient({
    token,
    proxy: mb.proxy,
    onWait: (seconds) => {
      mb.wait = seconds;
      render();
    },
  });
}

/** Form "mbconnect": check the token and list the administrations it can read. */
export function submitMoneybirdConnect(form) {
  const mb = moneybirdState();
  if (mb.busy) return undefined;
  const typed = form.get('mbtoken');
  const proxyText = form.get('mbproxy');
  if (typed === '') return { error: 'Vul je Moneybird-token in.' };
  let proxy = '';
  if (proxyText !== '') {
    const clean = cleanRelayUrl(proxyText);
    if (clean.error) return { error: clean.error };
    proxy = clean.url;
  }
  mb.proxy = proxy;
  token = typed;
  run(async (m) => {
    const client = clientFor(m);
    const admins = await listAdministrations(client);
    if (admins.length === 0) throw new MoneybirdError('request', 'Dit token geeft geen toegang tot een administratie.');
    m.admins = admins;
    m.form = null;
    m.accounts = {};
    for (const admin of admins) {
      try {
        m.accounts[admin.id] = await listFinancialAccounts(client, admin.id);
      } catch (error) {
        if (!(error instanceof MoneybirdError) || error.kind !== 'scope') throw error;
        m.accounts[admin.id] = [];
      }
    }
    m.note = `Verbonden. Gevonden: ${admins.length === 1 ? 'één administratie' : `${admins.length} administraties`}. Kies wat je wilt ophalen.`;
  });
  return undefined;
}

/** Form "mbfetch": fetch the chosen parts and make the list to check. */
export function submitMoneybirdFetch(form) {
  const mb = moneybirdState();
  if (mb.busy || !mb.admins || token === '') return undefined;
  const administrationId = form.get('administration');
  const admin = mb.admins.find((a) => a.id === administrationId);
  if (!admin) return { error: 'Kies een administratie.' };
  const since = form.get('since');
  if (!isValidIso(since)) return { error: 'Kies een geldige begindatum.' };
  if (since > today()) return { error: 'De begindatum ligt in de toekomst.' };
  const parts = { contacts: form.has('contacts'), sales: form.has('sales'), purchases: form.has('purchases'), bank: form.has('bank') };
  if (!Object.values(parts).some(Boolean)) return { error: 'Kies minstens één onderdeel.' };
  const accountIds = form.all('account');
  if (parts.bank && accountIds.length === 0) return { error: 'Kies minstens één bankrekening, of zet de banktransacties uit.' };
  const accounts = mb.accounts[administrationId] ?? [];
  if (parts.bank && accountIds.some((id) => accounts.find((a) => a.id === id)?.currency !== 'EUR')) return { error: 'Alleen rekeningen in euro worden ondersteund.' };
  // Remember what was chosen: the page is redrawn while the fetch runs (and after a failure), and the form must show the same choices.
  mb.form = { administration: administrationId, since, ...parts, accountIds };
  run(async (m) => {
    const raw = await fetchAdministration(clientFor(m), {
      administrationId, since, today: today(), accountIds, parts, onStep: (text) => { m.step = text; render(); },
    });
    m.plan = buildPlan(raw, store.data);
    m.administration = admin.name;
    token = '';
    m.admins = null;
    m.accounts = {};
    m.note = 'Opgehaald. Het token is vergeten. Controleer de lijst hieronder; er is nog niets geboekt.';
  });
  return undefined;
}

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

function bookMessage(plan) {
  const parts = [];
  if (plan.sales.length) parts.push(plural(plan.sales.length, 'verkoopfactuur', 'verkoopfacturen'));
  if (plan.expenses.length) parts.push(plural(plan.expenses.length, 'uitgave', 'uitgaven'));
  if (plan.bank.length) parts.push(plural(plan.bank.length, 'bankregel', 'bankregels'));
  if (plan.contacts.length) parts.push(plural(plan.contacts.length, 'contact', 'contacten'));
  return `Boek ${parts.join(', ')} uit Moneybird? Maak eerst een back-up als je Lumika al met echte gegevens gebruikt.`;
}

export const MONEYBIRD_ACTIONS = {
  'mb-apply': () => {
    const mb = moneybirdState();
    const { plan } = mb;
    if (!plan) return;
    state.pending = {
      message: bookMessage(plan),
      apply: () => {
        const result = applyPlan(store.data, plan);
        mb.plan = null;
        mb.note = `Geboekt: ${plural(result.sales, 'verkoopfactuur', 'verkoopfacturen')}, ${plural(result.expenses, 'uitgave', 'uitgaven')}, ${plural(result.bank, 'bankregel', 'bankregels')} (${result.linked} aan een boeking gekoppeld) en ${plural(result.contacts.added, 'nieuw contact', 'nieuwe contacten')}.`;
        return { message: 'Moneybird-gegevens geboekt' };
      },
    };
    render();
  },
  'mb-forget': () => {
    token = '';
    Object.assign(moneybirdState(), { admins: null, accounts: {}, form: null, error: '', note: 'Het token is vergeten.' });
    render();
  },
  'mb-reset': () => {
    token = '';
    const mb = moneybirdState();
    Object.assign(mb, { admins: null, accounts: {}, plan: null, form: null, error: '', note: '' });
    render();
  },
};

/** The default start day: the first of January of last year. */
export const defaultMoneybirdSince = () => `${yearOf(today()) - 1}-01-01`;
