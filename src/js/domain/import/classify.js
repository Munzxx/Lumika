// Recognises what a bank line is, without ever turning a bank line into revenue. Revenue only comes
// from Shopify orders; a bank line can only be matched to a payout, booked as a cost, recorded as a
// private movement, or marked neutral ("overig") with a reason. Whatever stays undecided is kept as "niet gekoppeld".

import { formatMoney } from '../../core/money.js';

// open: keep the line on the Bank page, still to be linked; drop: do not keep it at all (it will come back at the next import).
export const ACTIONS_DEBIT = ['open', 'expense', 'private', 'neutral', 'drop'];
export const ACTIONS_CREDIT = ['open', 'private', 'neutral', 'drop'];

const MOLLIE_REFERENCE = /\d{6,}\.\d{3,4}\.\d{2}\b/; // the bank often writes a letter in front: T19676583.2611.01
const SMALL = 100; // verification amounts are at most one euro

/**
 * @param {{amount: number, text: string, name: string, desc: string}} line text is lower case name plus description
 * @param {{rules: {match: string, action: string, cat: string, party: string}[], mollieRefs: Map<string, number>}} context
 * @returns {{action: string, note: string, cat?: string, party?: string, warning?: string, fixed?: boolean}}
 */
export function classifyBankLine(line, { rules, mollieRefs }) {
  const { amount, text } = line;

  for (const rule of rules) {
    if (!rule.match || !text.includes(rule.match.toLowerCase())) continue;
    const note = `Regel: bevat "${rule.match}"`;
    if (rule.action === 'expense' && amount >= 0) {
      return { action: 'open', note, warning: `De regel "${rule.match}" is voor uitgaven, maar dit is een bijschrijving.` };
    }
    return { action: rule.action, note, cat: rule.cat, party: rule.party };
  }

  if (text.includes('mollie')) {
    const ref = MOLLIE_REFERENCE.exec(`${line.name} ${line.desc}`)?.[0];
    if (ref && mollieRefs.has(ref)) {
      return {
        action: 'open',
        note: '',
        warning: `Het bedrag (${formatMoney(amount)}) wijkt af van de Mollie-afrekening ${ref} (${formatMoney(mollieRefs.get(ref))}). Controleer dit eerst.`,
      };
    }
    if (ref && amount > 0) {
      return { action: 'matched', fixed: true, note: `Mollie-afrekening ${ref} (niet in deze import, bedrag niet gecontroleerd)` };
    }
    if (/verify|verificat/.test(text) && Math.abs(amount) <= SMALL) {
      return { action: 'neutral', note: 'Verificatie bij het koppelen van je Mollie-rekening' };
    }
  }

  if (text.includes('google')) {
    if (amount > 0 && amount <= SMALL) return { action: 'neutral', note: 'Verificatiestorting van Google' };
    if (amount < 0) return { action: 'neutral', note: 'Betaling aan Google Ads; de kosten komen uit het Google Ads-rapport' };
  }

  if (text.includes('shopify')) {
    return { action: 'open', note: '', warning: 'Importeer ook de Shopify-uitbetalingen (Finance > Payouts > Export), dan kan deze regel worden afgestemd.' };
  }

  return { action: 'open', note: '' };
}
