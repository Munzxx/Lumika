// Builds the check list ("controlelijst") from the collected sources: what would be booked, and why.
// The central rule: revenue comes ONLY from Shopify orders. Mollie, Shopify payouts, Google Ads and
// the bank can only be matched to those orders, or add costs and private movements. Nothing here
// changes the data; apply.js books what the person selected.

import { monthName } from '../../core/dates.js';
import { formatMoney, vatInGross } from '../../core/money.js';
import { saleAmounts } from '../vat.js';
import { ACTIONS_CREDIT, ACTIONS_DEBIT, classifyBankLine } from './classify.js';
import { daysBetween, lastDayOfMonth } from './dates.js';
import { regionOf } from './shopify-orders.js';
import { rankReceipts, suggestReceipts } from '../receipts.js';

export const SOURCE_PRIVATE = 'private';
export const SOURCE_BUSINESS = 'business';

/** Sections of the check list, in the order they are shown. */
export const SECTIONS = [
  ['sales', 'Verkopen', 'Omzet komt alleen uit Shopify-bestellingen.'],
  ['costs', 'Kosten', 'Kosten van Mollie, PayPal, Shopify, Collective en Google Ads.'],
  ['payments', 'Google Ads-betalingen', 'Een betaling aan Google is geen kost; de kosten staan hierboven. Hier leg je vast waar het geld vandaan kwam.'],
  ['bank', 'Bankregels', 'Elke regel wordt bewaard op de pagina Bank. Kies hier al wat het is, of laat de regel open en koppel hem later.'],
];

const newItem = (fields) => ({ warnings: [], known: false, needsSource: false, fixed: false, ...fields });

/** The decision for an item: what the person chose, on top of the item's defaults. */
export const effective = (item, decisions) => ({ ...item.defaults, ...(decisions[item.id] ?? {}) });

function orderAmounts(order, kor) {
  if (kor) {
    return { amount: order.total, vatRate: 0, warning: order.taxes > 0 ? `Shopify rekende ${formatMoney(order.taxes)} btw, maar je gebruikt de KOR.` : '' };
  }
  if (order.taxes <= 0) return { amount: order.total, vatRate: 0, warning: '' };
  const rate = [21, 9].find((r) => Math.abs(vatInGross(order.total, r) - order.taxes) <= 1);
  return { amount: order.total - order.taxes, vatRate: rate ?? 21, warning: rate ? '' : 'Het btw-bedrag past niet bij 21% of 9%. Controleer het tarief.' };
}

function dedupeBank(lines, files) {
  const map = new Map();
  for (const line of lines) {
    if (!map.has(line.key)) {
      map.set(line.key, { ...line, role: files[line.file]?.role === 'private' ? 'private' : 'business', text: `${line.name} ${line.desc}`.toLowerCase(), claim: null });
    }
  }
  return [...map.values()].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
}

/**
 * @param {{sources: object, data: object, today: string}} input
 * @returns {{items: object[], checks: object[], ignored: {title: string, reason: string}[], knownCount: number, privateIgnored: number}}
 */
export function buildPlan({ sources, data, today }) {
  const kor = data.company.kor;
  const known = new Set();
  for (const entry of data.entries) if (entry.src) known.add(entry.src);
  for (const line of data.bankLines) known.add(line.key);

  const items = [];
  const checks = [];
  const ignored = [];
  let knownCount = 0;
  const bank = dedupeBank(sources.bank, sources.bankFiles);
  const roleSource = (line) => (line.role === 'private' ? SOURCE_PRIVATE : SOURCE_BUSINESS);

  const costItem = ({ key, date, amount, party, desc, cat, vatRate, foreign = false, needsSource = false, title, detail }) =>
    newItem({
      id: key,
      kind: 'cost',
      section: 'costs',
      key,
      date,
      amount,
      title,
      detail,
      needsSource,
      known: known.has(key),
      entry: { type: 'exp', date, party, desc, amount, vatRate: kor ? 0 : vatRate, cat, src: key, ...(foreign ? { foreign: true } : {}) },
      natura: needsSource ? { date, amount, desc: `Betaald van privé: ${party}` } : null,
      defaults: { include: true, source: '' },
    });

  // --- Shopify orders: the only source of revenue ---------------------------------------------
  const orderByReference = new Map();
  // Every known order with its date and what the customer paid, for matching a payment that has no reference.
  const orderList = new Map();
  for (const entry of data.entries) {
    if (entry.type !== 'inc') continue;
    const gross = saleAmounts(entry, kor).gross;
    if (entry.ref) orderByReference.set(entry.ref, { name: entry.desc, total: gross });
    if (entry.src?.startsWith('shopify:order:')) orderList.set(entry.src, { name: entry.desc, total: gross, date: entry.date });
  }
  for (const order of sources.orders) {
    if (order.reference) orderByReference.set(order.reference, { name: order.name, total: order.total });
    if (!order.cancelled && order.total > 0) orderList.set(`shopify:order:${order.name}`, { name: order.name, total: order.total, date: order.date });
    const key = `shopify:order:${order.name}`;
    if (order.cancelled) {
      ignored.push({ title: `Bestelling ${order.name}`, reason: 'geannuleerd' });
      continue;
    }
    if (order.total <= 0) {
      ignored.push({ title: `Bestelling ${order.name}`, reason: 'geen bedrag' });
      continue;
    }
    const amounts = orderAmounts(order, kor);
    const item = newItem({
      id: key,
      kind: 'order',
      section: 'sales',
      key,
      date: order.date,
      amount: order.total,
      title: `Bestelling ${order.name}`,
      detail: [order.method, order.reference && `ref. ${order.reference}`].filter(Boolean).join(' · '),
      known: known.has(key),
      entry: {
        type: 'inc',
        date: order.date,
        party: 'Webshopklant',
        desc: `Shopify ${order.name}`,
        amount: amounts.amount,
        vatRate: amounts.vatRate,
        status: 'paid',
        paidDate: order.paidDate || order.date,
        ref: order.reference.slice(0, 60),
        region: regionOf(order.country),
        src: key,
      },
      defaults: { include: true },
    });
    if (amounts.warning) item.warnings.push(amounts.warning);
    if (!['paid', 'partially_refunded'].includes(order.status)) {
      item.defaults.include = false;
      item.warnings.push(
        order.status === 'refunded'
          ? 'Volledig terugbetaald. Boek deze bestelling alleen als je ook zelf een creditnota toevoegt.'
          : `Nog niet betaald (status: ${order.status || 'onbekend'}).`,
      );
    }
    if (order.refunded > 0 && order.status !== 'refunded') {
      item.warnings.push(`Er is ${formatMoney(order.refunded)} terugbetaald. Lumika boekt dit niet automatisch: voeg zelf een creditnota toe.`);
    }
    if (item.known) knownCount++;
    else items.push(item);
  }

  // --- Mollie settlements: link payments to orders, book the withheld fees ----------------------
  const mollieRefs = new Map();
  for (const settlement of sources.settlements) {
    mollieRefs.set(settlement.ref, settlement.total);
    const warnings = [];
    let matched = 0;
    for (const payment of settlement.payments) {
      const order = orderByReference.get(payment.description);
      if (!order) {
        warnings.push(`Geen Shopify-bestelling gevonden voor betaling ${payment.id} (${formatMoney(payment.amount)}). Importeer ook de bestellingen. Er wordt geen omzet voor geboekt.`);
      } else if (order.total !== payment.amount) {
        warnings.push(`Betaling ${payment.id}: ${formatMoney(payment.amount)} betaald, maar bestelling ${order.name} is ${formatMoney(order.total)}.`);
      } else {
        matched++;
      }
      if (payment.status && payment.status !== 'paidout') warnings.push(`Betaling ${payment.id} heeft de status "${payment.status}".`);
      if (payment.refunded > 0) warnings.push(`Betaling ${payment.id} is deels of geheel terugbetaald (${formatMoney(payment.refunded)}). Voeg zelf een creditnota toe.`);
    }
    for (const other of settlement.others) warnings.push(`Regel "${other.description}" (${formatMoney(other.amount)}) is geen betaling of kosten en wordt niet verwerkt.`);

    const feeTotal = settlement.fees.reduce((sum, fee) => sum + fee.amount, 0);
    const paymentsTotal = settlement.payments.reduce((sum, payment) => sum + payment.settled, 0);
    const line = bank.find((l) => !l.claim && l.amount === settlement.total && l.text.includes(settlement.ref.toLowerCase()));
    if (line) {
      line.claim = { note: `Mollie-afrekening ${settlement.ref}: ${settlement.payments.length} betalingen, kosten ${formatMoney(-feeTotal)}` };
    } else if (settlement.total > 0) {
      warnings.push('Er is (nog) geen bankregel gevonden voor deze uitbetaling. Importeer ook je bankbestand.');
    }
    checks.push({
      id: `check:mollie:${settlement.ref}`,
      level: warnings.length ? 'warn' : 'ok',
      title: `Mollie-afrekening ${settlement.ref}`,
      detail: `${matched} van ${settlement.payments.length} betalingen gekoppeld aan een bestelling · betalingen ${formatMoney(paymentsTotal)} · kosten ${formatMoney(-feeTotal)} · uitbetaald ${formatMoney(settlement.total)}`,
      warnings,
    });
    settlement.fees.forEach((fee, i) => {
      const key = `mollie:fees:${settlement.ref}:${fee.invoice || i + 1}`;
      const amount = -fee.amount;
      if (amount <= 0) return;
      const item = costItem({
        key,
        date: fee.date || settlement.payments.at(-1)?.date || today,
        amount,
        party: 'Mollie',
        desc: `Betaalkosten Mollie, afrekening ${settlement.ref}${fee.invoice ? `, factuur ${fee.invoice}` : ''}`,
        cat: 'Bankkosten',
        vatRate: 21,
        title: `Mollie-kosten, afrekening ${settlement.ref}`,
        detail: fee.invoice ? `Factuur ${fee.invoice}` : fee.description,
      });
      if (item.known) knownCount++;
      else items.push(item);
    });
  }

  // --- Shopify payouts: fees and Collective purchases as costs, charges only checked ------------
  const payoutSeen = new Map();
  for (const payout of sources.payouts) {
    if (payout.status !== 'paid') {
      ignored.push({ title: `Shopify-uitbetaling ${payout.date}`, reason: `status "${payout.status}" (nog niet uitbetaald)` });
      continue;
    }
    const base = `shopify:payout:${payout.date}:${payout.total}`;
    const n = (payoutSeen.get(base) ?? 0) + 1;
    payoutSeen.set(base, n);
    const stem = n === 1 ? base : `${base}:${n}`;
    const warnings = [];
    const parts = payout.charges + payout.refunds + payout.adjustments + payout.salesTax + payout.advances + payout.reserved + payout.retried;
    if (parts + payout.fees !== payout.total && parts - payout.fees !== payout.total) {
      warnings.push('De onderdelen (omzet, terugbetalingen, aanpassingen, kosten) tellen niet op tot het totaal. Controleer de uitbetaling in Shopify.');
    }
    if (payout.refunds !== 0) warnings.push(`Terugbetalingen van ${formatMoney(Math.abs(payout.refunds))} zijn niet automatisch verwerkt. Voeg zelf een creditnota toe.`);
    if (payout.adjustments > 0) warnings.push(`Een positieve aanpassing van ${formatMoney(payout.adjustments)} is niet verwerkt.`);
    for (const [label, value] of [['verkoopbelasting', payout.salesTax], ['voorschotten', payout.advances], ['gereserveerd bedrag', payout.reserved], ['opnieuw geprobeerd bedrag', payout.retried]]) {
      if (value !== 0) warnings.push(`${label} (${formatMoney(value)}) is niet verwerkt.`);
    }

    const debit = payout.total < 0;
    const bankLine = bank.find((l) => {
      if (l.claim || l.amount !== payout.total) return false;
      if (payout.bankReference && l.text.includes(payout.bankReference.toLowerCase())) return true;
      const gap = daysBetween(payout.date, l.date);
      return l.text.includes('shopify') && (debit ? Math.abs(gap) <= 7 : gap >= -1 && gap <= 10);
    });
    if (bankLine) bankLine.claim = { note: debit ? `Shopify-incasso van ${payout.date}` : `Shopify-uitbetaling van ${payout.date}` };

    const added = [];
    if (payout.fees !== 0) {
      added.push(costItem({
        key: `${stem}:fees`,
        date: payout.date,
        amount: Math.abs(payout.fees),
        party: 'Shopify Payments',
        desc: `Kosten Shopify Payments, uitbetaling ${payout.date}`,
        cat: 'Bankkosten',
        vatRate: 21,
        title: `Shopify Payments-kosten, uitbetaling ${payout.date}`,
        detail: 'Betaalkosten die Shopify inhoudt',
      }));
    }
    if (payout.adjustments < 0) {
      const item = costItem({
        key: `${stem}:adj`,
        date: payout.date,
        amount: -payout.adjustments,
        party: 'Shopify Collective',
        desc: `Inkoop via Shopify Collective, uitbetaling ${payout.date}`,
        cat: 'Inkoop en materiaal',
        vatRate: 21,
        needsSource: debit,
        title: `Inkoop via Shopify Collective, ${payout.date}`,
        detail: debit ? 'Shopify heeft dit bedrag geïncasseerd' : 'Verrekend in een uitbetaling',
      });
      if (bankLine) item.defaults.source = roleSource(bankLine);
      added.push(item);
    }
    for (const item of added) {
      if (item.known) knownCount++;
      else items.push(item);
    }
    checks.push({
      id: `check:payout:${stem}`,
      level: warnings.length ? 'warn' : 'ok',
      title: `Shopify-uitbetaling ${payout.date}`,
      detail: `Omzet (charges) ${formatMoney(payout.charges)} · kosten ${formatMoney(Math.abs(payout.fees))} · aanpassingen ${formatMoney(payout.adjustments)} · totaal ${formatMoney(payout.total)}. De omzet staat al bij de bestellingen.`,
      warnings,
    });
  }

  // --- PayPal: customer payments linked to orders, fees as costs, withdrawals found in the bank ---
  // The PayPal file also holds private purchases; the parser has already left those out. A payment is linked
  // to its order by the transaction reference (Shopify's "Payment Reference"), or when that is missing by the
  // exact amount on (nearly) the same day, which is then shown as something to check.
  const paypal = sources.paypal;
  if (paypal.payments.length || paypal.refunds.length || paypal.withdrawals.length) {
    const warnings = [];
    const payments = [...paypal.payments].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.ref < b.ref ? -1 : 1));
    const used = new Set();
    const linked = new Map(); // payment reference -> {order, via}
    for (const payment of payments) {
      const order = orderByReference.get(payment.ref);
      if (order) {
        linked.set(payment.ref, { order, via: 'reference' });
        used.add(order.name);
      }
    }
    const ambiguous = new Map();
    for (const payment of payments) {
      if (linked.has(payment.ref)) continue;
      const found = [...orderList.values()].filter((o) => !used.has(o.name) && o.total === payment.gross && Math.abs(daysBetween(o.date, payment.date)) <= 2);
      if (found.length === 1) {
        linked.set(payment.ref, { order: found[0], via: 'amount' });
        used.add(found[0].name);
      } else if (found.length > 1) {
        ambiguous.set(payment.ref, found);
      }
    }

    let matched = 0;
    for (const payment of payments) {
      const link = linked.get(payment.ref);
      const label = `PayPal-betaling van ${payment.date} (${formatMoney(payment.gross)})`;
      if (link) {
        if (link.order.total !== payment.gross) {
          warnings.push(`${label}: bestelling ${link.order.name} is ${formatMoney(link.order.total)}.`);
        } else {
          matched++;
          if (link.via === 'amount') warnings.push(`${label} is aan bestelling ${link.order.name} gekoppeld op bedrag en datum, niet op referentie. Controleer dit.`);
        }
      } else if (ambiguous.has(payment.ref)) {
        warnings.push(`${label} past bij meerdere bestellingen (${ambiguous.get(payment.ref).map((o) => o.name).join(', ')}). Er is niets gekoppeld.`);
      } else {
        warnings.push(`Geen Shopify-bestelling gevonden voor ${label}. Importeer ook de bestellingen. Er wordt geen omzet voor geboekt.`);
      }
      if (payment.fee < 0) {
        const orderName = link?.order.name;
        const item = costItem({
          key: `paypal:fee:${payment.ref}`,
          date: payment.date,
          amount: -payment.fee,
          party: 'PayPal',
          desc: `Betaalkosten PayPal${orderName ? `, ${orderName}` : ''}`,
          cat: 'Bankkosten',
          vatRate: 0,
          title: `PayPal-kosten${orderName ? `, ${orderName}` : ''}`,
          detail: `Betaling ${formatMoney(payment.gross)}, netto ${formatMoney(payment.net)}`,
        });
        if (item.known) knownCount++;
        else items.push(item);
      }
    }
    for (const refund of paypal.refunds) {
      warnings.push(`Terugbetaling aan een klant van ${refund.date} (${formatMoney(refund.amount)}) is niet automatisch verwerkt. Voeg zelf een creditnota toe.`);
    }

    let found = 0;
    for (const withdrawal of paypal.withdrawals) {
      const line = bank.find((l) => {
        const gap = daysBetween(withdrawal.date, l.date);
        return !l.claim && l.role !== 'private' && l.amount === withdrawal.amount && l.text.includes('paypal') && gap >= -1 && gap <= 7;
      });
      if (line) {
        line.claim = { note: `PayPal-opname van ${withdrawal.date}` };
        found++;
      }
    }

    const total = (pick) => payments.reduce((sum, payment) => sum + pick(payment), 0);
    const ignored = Object.values(paypal.ignored).reduce((sum, n) => sum + n, 0);
    const count = (n, one, many) => `${n} ${n === 1 ? one : many}`;
    checks.push({
      id: 'check:paypal',
      level: warnings.length ? 'warn' : payments.length ? 'ok' : 'info',
      title: 'PayPal-transacties',
      detail: [
        `${count(payments.length, 'klantbetaling', 'klantbetalingen')}, ${matched} gekoppeld aan een bestelling`,
        `bruto ${formatMoney(total((p) => p.gross))} · kosten ${formatMoney(-total((p) => p.fee))} · netto ${formatMoney(total((p) => p.net))}`,
        `${count(paypal.withdrawals.length, 'opname', 'opnames')}${bank.length ? `, ${found} teruggevonden op je bankrekening (de rest kan naar je privérekening zijn gegaan)` : ''}`,
        `${count(ignored, 'andere regel', 'andere regels')} (aankopen, abonnementen, privé) genegeerd en niet bewaard`,
      ].join(' · '),
      warnings,
    });
  }

  // --- Google Ads: costs per complete month, payments are a different thing ---------------------
  if (sources.gads) {
    const { period, days, payments } = sources.gads;
    const months = new Map();
    for (const day of days) months.set(day.date.slice(0, 7), (months.get(day.date.slice(0, 7)) ?? 0) + day.net);
    for (const [month, net] of [...months].sort()) {
      const last = lastDayOfMonth(month);
      const label = `${monthName(Number(month.slice(5, 7)) - 1)} ${month.slice(0, 4)}`;
      const complete = period && period.from <= `${month}-01` && period.to >= last && last < today;
      if (!complete) {
        const reason = last >= today ? 'de maand is nog niet afgelopen' : period ? `het rapport loopt van ${period.from} tot ${period.to} en dekt niet de hele maand` : 'de periode van het rapport is onbekend';
        checks.push({ id: `check:gads:${month}`, level: 'info', title: `Google Ads ${label}: nog niet geboekt`, detail: `Kosten tot nu toe ${formatMoney(net)}. Export de hele maand na afloop, want ${reason}.`, warnings: [] });
        continue;
      }
      if (net <= 0) continue;
      const item = costItem({
        key: `gads:cost:${month}`,
        date: last,
        amount: net,
        party: 'Google Ads',
        desc: `Google Ads, ${label}`,
        cat: 'Marketing',
        vatRate: 0,
        foreign: true,
        title: `Google Ads ${label}`,
        detail: 'Kosten van de campagnes in die maand, na tegoeden',
      });
      if (item.known) knownCount++;
      else items.push(item);
    }
    for (const payment of payments) {
      const item = newItem({
        id: payment.key,
        kind: 'adpay',
        section: 'payments',
        key: payment.key,
        date: payment.date,
        amount: payment.amount,
        title: `Betaling aan Google, ${formatMoney(payment.amount)}`,
        detail: payment.label,
        needsSource: true,
        known: known.has(payment.key),
        natura: { date: payment.date, amount: payment.amount, desc: `Google Ads-betaling betaald van privé (${payment.label})` },
        defaults: { include: true, source: '' },
      });
      const bankLine = bank.find((l) => !l.claim && l.amount === -payment.amount && l.text.includes('google') && Math.abs(daysBetween(payment.date, l.date)) <= 5);
      if (bankLine) {
        bankLine.claim = { note: `Google Ads-betaling van ${payment.date}` };
        item.defaults.source = roleSource(bankLine);
      }
      if (item.known) knownCount++;
      else items.push(item);
    }
  }

  // --- Bank lines: every line gets a status; revenue is never created from here --------------
  const rules = data.importRules;
  const suggestedReceipts = new Set(); // a receipt is suggested for one line only, the one it fits best
  // The same payment can arrive twice: once from a CSV file and once from the bank link. The two have different
  // keys, so a stored line of the other kind with the same day and amount is a warning, not a booking.
  const originOf = (key) => (key.startsWith('bunq:') ? 'bunq' : 'file');
  const storedElsewhere = new Set(data.bankLines.map((l) => `${originOf(l.key)}|${l.date}|${l.amount}`));
  let privateIgnored = 0;
  for (const line of bank) {
    // Lines of a private account only confirm that something was paid privately. They are never stored.
    if (line.role === 'private') {
      privateIgnored++;
      continue;
    }
    if (known.has(line.key)) {
      knownCount++;
      continue;
    }
    const suggestion = line.claim ? { action: 'matched', note: line.claim.note, fixed: true } : classifyBankLine(line, { rules, mollieRefs });
    const action = suggestion.action;
    const debit = line.amount < 0;
    const target = { amount: -line.amount, date: line.date };
    const fits = debit ? suggestReceipts(data.receipts, target).filter((r) => !suggestedReceipts.has(r.id)) : [];
    if (fits.length === 1) suggestedReceipts.add(fits[0].id);
    const otherOrigin = originOf(line.key) === 'bunq' ? 'file' : 'bunq';
    const maybeTwice = storedElsewhere.has(`${otherOrigin}|${line.date}|${line.amount}`);
    const warnings = [
      ...(suggestion.warning ? [suggestion.warning] : []),
      ...(maybeTwice ? [`Er is al een bankregel van dezelfde dag en hetzelfde bedrag bewaard, uit ${otherOrigin === 'bunq' ? 'de bankkoppeling' : 'een bankbestand'}. Dit is mogelijk dezelfde betaling; kies dan Niet bewaren.`] : []),
    ];
    items.push(newItem({
      id: line.key,
      kind: 'bank',
      section: 'bank',
      key: line.key,
      date: line.date,
      amount: line.amount,
      title: line.name || 'Bankregel',
      detail: line.desc,
      fixed: Boolean(suggestion.fixed),
      actions: action === 'matched' ? ['matched', 'open', 'drop'] : line.amount < 0 ? ACTIONS_DEBIT : ACTIONS_CREDIT,
      line: { key: line.key, date: line.date, amount: line.amount, name: line.name, desc: line.desc },
      warnings,
      receiptIds: debit ? rankReceipts(data.receipts, target).map((r) => r.id) : [],
      receiptHint: fits.length > 1 ? 'Meerdere bonnen passen bij dit bedrag. Kies zelf de juiste.' : '',
      defaults: { include: !maybeTwice, action: maybeTwice ? 'drop' : action, note: suggestion.note || '', cat: suggestion.cat || 'Overig', party: suggestion.party || '', receipt: fits.length === 1 ? fits[0].id : '' },
    }));
  }

  const order = { sales: 0, costs: 1, payments: 2, bank: 3 };
  items.sort((a, b) => order[a.section] - order[b.section] || (a.date < b.date ? -1 : a.date > b.date ? 1 : a.id < b.id ? -1 : 1));
  return { items, checks, ignored, knownCount, privateIgnored };
}

/** What stops the selected items from being booked, as readable messages. Empty means ready. */
export function validatePlan(plan, decisions) {
  const problems = [];
  const usedReceipts = new Set();
  for (const item of plan.items) {
    const decision = effective(item, decisions);
    if (!decision.include) continue;
    if (item.kind === 'bank' && decision.action === 'expense' && decision.receipt) {
      if (!item.receiptIds.includes(decision.receipt)) problems.push(`De gekozen bon bij "${item.title}" bestaat niet meer of is al gekoppeld.`);
      else if (usedReceipts.has(decision.receipt)) problems.push(`Dezelfde bon is bij twee bankregels gekozen ("${item.title}"). Kies per regel een andere bon.`);
      usedReceipts.add(decision.receipt);
    }
    if (item.needsSource && decision.source !== SOURCE_PRIVATE && decision.source !== SOURCE_BUSINESS) {
      problems.push(`Kies bij "${item.title}" of je dit zakelijk of privé hebt betaald.`);
    }
    if (item.kind === 'bank' && decision.action === 'expense' && item.amount >= 0) {
      problems.push(`"${item.title}" is een bijschrijving en kan niet als kosten worden geboekt.`);
    }
  }
  return problems;
}
