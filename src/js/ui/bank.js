// Controller of the bank link on the import page. The work is asynchronous (calls to the Worker), so the
// form handlers here start it and return nothing; the page is redrawn when the answer is in.
// Fetched transactions go into the same check list as a bank file. Nothing is booked before the person confirms.

import { today } from '../core/clock.js';
import { addDays, isValidIso, yearOf } from '../core/dates.js';
import { BankError, cleanProxyUrl, connect, fetchPayments, refreshAccounts } from '../bank/bunq.js';
import { ingestBankLines } from '../domain/import/ingest.js';
import { clearLink, loadLink, saveLink } from '../store/bank-link.js';
import { importer } from './importer.js';
import { render } from './render.js';
import { state } from './state.js';

export const bankState = () => (state.bank ??= { busy: false, error: '', note: '', draftProxy: '', draftKey: '', latest: null });

/** From which day to fetch: a week before the last fetch (duplicates are skipped), else the start of this year. */
export function defaultSince(link) {
  if (link?.lastFetch && isValidIso(link.lastFetch)) return addDays(link.lastFetch, -7);
  return `${yearOf(today())}-01-01`;
}

const messageOf = (error) => (error instanceof BankError ? error.message : 'Er ging iets mis bij het ophalen. Probeer het later opnieuw.');

async function run(task) {
  const bank = bankState();
  bank.busy = true;
  bank.error = '';
  bank.note = '';
  render();
  try {
    await task(bank);
  } catch (error) {
    bank.error = messageOf(error);
  } finally {
    bank.busy = false;
    render();
  }
}

/** Form "bankconnect": register with bunq through the Worker. */
export function submitBankConnect(form) {
  const bank = bankState();
  if (bank.busy) return undefined;
  const proxy = cleanProxyUrl(form.get('proxy'));
  const apiKey = form.get('apikey');
  bank.draftProxy = form.get('proxy');
  bank.draftKey = apiKey;
  if (proxy.error) return { error: proxy.error };
  if (apiKey === '') return { error: 'Vul je bunq API-sleutel in.' };
  run(async (b) => {
    const { credentials, accounts, environment } = await connect({ proxy: proxy.url, apiKey });
    const usable = accounts.filter((a) => a.currency === 'EUR');
    saveLink({ ...credentials, accounts, accountId: usable.length === 1 ? usable[0].id : null, lastFetch: '' });
    b.draftKey = '';
    b.note = `Gekoppeld${environment === 'sandbox' ? ' (testomgeving van bunq)' : ''}. Kies een rekening en haal je transacties op.`;
  });
  return undefined;
}

/** Form "bankfetch": fetch the payments of the chosen account and put them in the check list. */
export function submitBankFetch(form) {
  const bank = bankState();
  const link = loadLink();
  if (bank.busy || !link) return undefined;
  const accountId = Number(form.get('account'));
  const since = form.get('since');
  if (!link.accounts.some((a) => a.id === accountId && a.currency === 'EUR')) return { error: 'Kies een rekening in euro.' };
  if (!isValidIso(since)) return { error: 'Kies een geldige begindatum.' };
  if (since > today()) return { error: 'De begindatum ligt in de toekomst.' };
  run(async (b) => {
    const result = await fetchPayments(link, accountId, since);
    const account = link.accounts.find((a) => a.id === accountId);
    const name = `bunq ${account.description}${account.last4 ? ` …${account.last4}` : ''} vanaf ${since}`;
    const imp = importer();
    imp.results.push({ name, ...ingestBankLines(imp.sources, name, result.lines, result.issues) });
    imp.decisions = {};
    saveLink({ ...link, accountId, lastFetch: today() });
    b.latest = result.newestCreated || null;
    b.note = result.lines.length
      ? `${result.lines.length} transacties opgehaald. Controleer ze hieronder in de controlelijst.`
      : 'Er zijn in deze periode geen transacties gevonden.';
  });
  return undefined;
}

export const BANK_ACTIONS = {
  'bank-refresh': () => {
    const link = loadLink();
    if (!link || bankState().busy) return;
    run(async (b) => {
      const accounts = await refreshAccounts(link);
      saveLink({ ...link, accounts });
      b.note = 'De lijst met rekeningen is bijgewerkt.';
    });
  },
  'bank-disconnect': () => {
    state.confirm = 'bank-disconnect';
    render();
  },
  'bank-disconnect-no': () => {
    state.confirm = null;
    render();
  },
  'bank-disconnect-yes': () => {
    clearLink();
    state.confirm = null;
    Object.assign(bankState(), { error: '', note: 'Ontkoppeld. Zet de API-sleutel ook uit in de bunq-app als je hem niet meer gebruikt.', latest: null });
    render();
  },
};
