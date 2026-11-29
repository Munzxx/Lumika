// Reads one chosen file: recognises what it is, parses it and adds it to the collected sources.
// The sources are kept in memory only, until the person confirms the bookings in the check list.

import { ImportError, norm, parseCsv } from './csv-parse.js';
import { findBankHeader, parseBankLines } from './bank.js';
import { parseGoogleAds } from './google-ads.js';
import { parseMollieSettlement } from './mollie.js';
import { parsePaypalTransactions } from './paypal.js';
import { parseShopifyOrders } from './shopify-orders.js';
import { parseShopifyPayouts } from './shopify-payouts.js';

export const SOURCE_LABELS = {
  'shopify-orders': 'Shopify-bestellingen',
  'mollie-settlement': 'Mollie-afrekening',
  'shopify-payouts': 'Shopify-uitbetalingen',
  paypal: 'PayPal-transacties',
  'google-ads': 'Google Ads-rapport',
  bank: 'Bankbestand',
};

export function emptySources() {
  // paypal.ignored: per file, how many rows were left alone (private purchases and the like)
  return { orders: [], settlements: [], payouts: [], paypal: { payments: [], refunds: [], withdrawals: [], ignored: {} }, bank: [], bankFiles: [], gads: null, files: [] };
}

/** What kind of export the header rows say this is. */
export function detectKind(rows) {
  const sets = rows.slice(0, 12).map((row) => new Set(row.map(norm)));
  const has = (...names) => sets.some((set) => names.every((name) => set.has(name)));
  if (has('financial status', 'payment reference')) return 'shopify-orders';
  if (has('settlement reference', 'settlement amount')) return 'mollie-settlement';
  if (has('payout date', 'bank reference', 'charges')) return 'shopify-payouts';
  if (has('running balance', 'costs', 'credits')) return 'google-ads';
  if (has('bruto', 'kosten', 'net', 'transactiereferentie') || has('gross', 'fee', 'net', 'transaction id')) return 'paypal';
  if (has('transaction date', 'payout date', 'fee', 'net')) return 'shopify-transactions';
  return 'bank';
}

function addUnique(list, items, keyOf) {
  const known = new Set(list.map(keyOf));
  let added = 0;
  for (const item of items) {
    if (known.has(keyOf(item))) continue;
    known.add(keyOf(item));
    list.push(item);
    added++;
  }
  return added;
}

/** Bank lines belong to a file, and the person says whether that file is the business or a private account. */
function addBankLines(sources, fileName, lines) {
  const file = sources.bankFiles.length;
  sources.bankFiles.push({ name: fileName, role: 'business' });
  for (const line of lines) sources.bank.push({ ...line, file });
}

/**
 * Adds the contents of one file to `sources`.
 * @returns {{ok: true, kind: string, label: string, summary: string, issues: string[]}
 *   | {ok: false, message: string}
 *   | {ok: 'mapping', rows: string[][], header: string[], headerIndex: number, mapping: Record<string, number>}}
 */
export function ingestText(sources, fileName, text) {
  try {
    const rows = parseCsv(text);
    if (rows.length === 0) throw new ImportError('Het bestand is leeg');
    const kind = detectKind(rows);
    let summary;
    let issues = [];

    if (kind === 'shopify-transactions') {
      throw new ImportError('Dit is de Shopify Payments-transactie-export. Lumika leest de uitbetalingen (Finance > Payouts > Export), niet de transacties.');
    } else if (kind === 'shopify-orders') {
      const parsed = parseShopifyOrders(rows);
      const added = addUnique(sources.orders, parsed.orders, (o) => o.name);
      summary = `${parsed.orders.length} ${parsed.orders.length === 1 ? 'bestelling' : 'bestellingen'}${added < parsed.orders.length ? `, ${parsed.orders.length - added} al eerder gelezen` : ''}`;
      issues = parsed.issues;
    } else if (kind === 'mollie-settlement') {
      const parsed = parseMollieSettlement(rows);
      addUnique(sources.settlements, parsed.settlements, (s) => s.ref);
      summary = `${parsed.settlements.length} afrekening${parsed.settlements.length === 1 ? '' : 'en'}, ${parsed.settlements.reduce((n, s) => n + s.payments.length, 0)} betalingen`;
      issues = parsed.issues;
    } else if (kind === 'shopify-payouts') {
      const parsed = parseShopifyPayouts(rows);
      addUnique(sources.payouts, parsed.payouts, (p) => `${p.date}|${p.total}|${p.bankReference}`);
      summary = `${parsed.payouts.length} ${parsed.payouts.length === 1 ? 'uitbetaling' : 'uitbetalingen'}`;
      issues = parsed.issues;
    } else if (kind === 'paypal') {
      const parsed = parsePaypalTransactions(rows);
      addUnique(sources.paypal.payments, parsed.payments, (p) => p.ref);
      addUnique(sources.paypal.refunds, parsed.refunds, (r) => r.ref);
      addUnique(sources.paypal.withdrawals, parsed.withdrawals, (w) => w.ref);
      sources.paypal.ignored[fileName] = parsed.ignored;
      const n = parsed.payments.length;
      summary = `${n} klantbetaling${n === 1 ? '' : 'en'}, ${parsed.withdrawals.length} ${parsed.withdrawals.length === 1 ? 'opname' : 'opnames'}; ${parsed.ignored} andere regels genegeerd`;
      issues = parsed.issues;
    } else if (kind === 'google-ads') {
      const parsed = parseGoogleAds(rows);
      if (sources.gads) parsed.issues.push('Het vorige Google Ads-rapport is vervangen door dit bestand.');
      sources.gads = parsed;
      summary = `${parsed.days.length} dagen met kosten, ${parsed.payments.length} betalingen`;
      issues = parsed.issues;
    } else {
      const found = findBankHeader(rows);
      if (!found) {
        return { ok: 'mapping', rows, header: rows[0], headerIndex: 0, mapping: { date: -1, amount: -1, direction: -1, name: -1, desc: -1, account: -1 } };
      }
      const parsed = parseBankLines(rows, found.index, found.mapping);
      addBankLines(sources, fileName, parsed.lines);
      summary = `${parsed.lines.length} ${parsed.lines.length === 1 ? 'bankregel' : 'bankregels'}`;
      issues = parsed.issues;
    }
    sources.files.push({ name: fileName, kind, summary });
    return { ok: true, kind, label: SOURCE_LABELS[kind], summary, issues };
  } catch (error) {
    if (error instanceof ImportError) return { ok: false, message: error.message };
    throw error;
  }
}

/** Adds bank lines that were not read from a file, such as lines fetched from the bank itself. */
export function ingestBankLines(sources, name, lines, issues = []) {
  addBankLines(sources, name, lines);
  const summary = `${lines.length} ${lines.length === 1 ? 'bankregel' : 'bankregels'}`;
  sources.files.push({ name, kind: 'bank', summary });
  return { ok: true, kind: 'bank', label: SOURCE_LABELS.bank, summary, issues };
}

/** Adds the lines of a bank file whose columns the person picked by hand. */
export function ingestBankWithMapping(sources, fileName, rows, headerIndex, mapping) {
  try {
    const parsed = parseBankLines(rows, headerIndex, mapping);
    addBankLines(sources, fileName, parsed.lines);
    const summary = `${parsed.lines.length} ${parsed.lines.length === 1 ? 'bankregel' : 'bankregels'}`;
    sources.files.push({ name: fileName, kind: 'bank', summary });
    return { ok: true, kind: 'bank', label: SOURCE_LABELS.bank, summary, issues: parsed.issues };
  } catch (error) {
    if (error instanceof ImportError) return { ok: false, message: error.message };
    throw error;
  }
}
