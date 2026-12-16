// Books the selected items of a check list. Every created entry carries the key of its source line
// (`src`), so importing the same file again never books anything twice.

import { MAX_TEXT } from '../../constants.js';
import { nowMs } from '../../core/clock.js';
import { parseIso } from '../../core/dates.js';
import { newId } from '../../core/ids.js';
import { isModuleOn } from '../../modules/registry.js';
import { nextInvoiceNumber } from '../numbering.js';
import { linkReceipt } from '../receipts.js';
import { effective, SOURCE_BUSINESS, SOURCE_PRIVATE } from './plan.js';

const cut = (text, max) => String(text ?? '').slice(0, max);

function incomeEntry(data, e, webshop) {
  const entry = {
    id: newId(),
    type: 'inc',
    date: e.date,
    party: e.party,
    desc: cut(e.desc, MAX_TEXT.description),
    amount: e.amount,
    vatRate: e.vatRate,
    createdAt: nowMs(),
    x: webshop && e.region ? { region: e.region } : {},
    number: '',
    status: 'paid',
    paidDate: e.paidDate,
    due: e.date,
    src: cut(e.src, MAX_TEXT.source),
  };
  if (e.ref) entry.ref = cut(e.ref, MAX_TEXT.ref);
  if (data.company.autoNumber) entry.number = nextInvoiceNumber(data, parseIso(e.date).year);
  return entry;
}

function expenseEntry(e) {
  const entry = {
    id: newId(),
    type: 'exp',
    date: e.date,
    party: cut(e.party, MAX_TEXT.party),
    desc: cut(e.desc, MAX_TEXT.description),
    amount: e.amount,
    vatRate: e.vatRate,
    cat: cut(e.cat || 'Overig', MAX_TEXT.category),
    bizPct: 100,
    receipt: false,
    createdAt: nowMs(),
    x: {},
    src: cut(e.src, MAX_TEXT.source),
  };
  if (e.foreign) entry.foreign = true;
  return entry;
}

function privateEntry({ date, amount, dir, natura, desc, src }) {
  return { id: newId(), type: 'prv', date, party: '', desc: cut(desc, MAX_TEXT.description), amount: Math.abs(amount), dir, natura, createdAt: nowMs(), x: {}, src: cut(src, MAX_TEXT.source) };
}

const bankRecord = ({ key, date, amount, name, desc }, status, note, entryIds = []) => ({
  id: newId(),
  key: cut(key, MAX_TEXT.source),
  date,
  amount,
  name: cut(name, MAX_TEXT.name),
  desc: cut(desc, MAX_TEXT.source),
  status,
  note: cut(note, MAX_TEXT.source),
  entryIds,
});

/**
 * Books the selected items into `data`. Call validatePlan() first.
 * @returns {{inc: number, exp: number, prv: number, bank: number, receipts: number}} how many records were created (receipts: linked)
 */
export function applyPlan(data, plan, decisions) {
  const created = { inc: 0, exp: 0, prv: 0, bank: 0, receipts: 0 };
  const known = new Set();
  for (const entry of data.entries) if (entry.src) known.add(entry.src);
  for (const line of data.bankLines) known.add(line.key);
  const webshop = isModuleOn(data, 'webshop');
  const kor = data.company.kor;

  // A booking made from this line earlier, when the line itself was removed (older versions allowed that).
  const taken = new Set(data.bankLines.flatMap((l) => l.entryIds));
  const existing = (src) => {
    const entry = data.entries.find((e) => e.src === src && !taken.has(e.id));
    if (entry) taken.add(entry.id);
    return entry;
  };

  const addEntry = (entry) => {
    if (entry.src && known.has(entry.src)) return false;
    data.entries.push(entry);
    if (entry.src) known.add(entry.src);
    created[entry.type] += 1;
    return true;
  };
  const addBankLine = (record) => {
    if (known.has(record.key)) return false;
    data.bankLines.push(record);
    known.add(record.key);
    created.bank += 1;
    return true;
  };

  for (const item of plan.items) {
    if (item.known) continue;
    const decision = effective(item, decisions);
    if (!decision.include) continue;

    if (item.kind === 'order') {
      addEntry(incomeEntry(data, item.entry, webshop));
    } else if (item.kind === 'cost') {
      if (addEntry(expenseEntry(item.entry)) && item.needsSource && decision.source === SOURCE_PRIVATE) {
        addEntry(privateEntry({ ...item.natura, dir: 'in', natura: true, src: `${item.key}:prv` }));
      }
    } else if (item.kind === 'adpay') {
      if (decision.source === SOURCE_PRIVATE) {
        addEntry(privateEntry({ ...item.natura, dir: 'in', natura: true, src: item.key }));
      } else if (decision.source === SOURCE_BUSINESS) {
        addBankLine(bankRecord({ key: item.key, date: item.date, amount: -item.amount, name: 'Google Ads', desc: `Betaling (${item.detail})` }, 'other', 'Betaald vanaf de zakelijke rekening; de kosten staan bij de Google Ads-boeking'));
      }
    } else if (item.kind === 'bank') {
      const { line } = item;
      if (decision.action === 'drop' || known.has(line.key)) continue;
      if (decision.action === 'matched' || decision.action === 'neutral') {
        addBankLine(bankRecord(line, 'other', decision.note || 'Geen boeking nodig'));
      } else if (decision.action === 'private') {
        const src = `${line.key}:prv`;
        const entry = existing(src) ?? privateEntry({ date: line.date, amount: line.amount, dir: line.amount < 0 ? 'out' : 'in', natura: false, desc: `Privé: ${[line.name, line.desc].filter(Boolean).join(' · ')}`, src });
        addEntry(entry);
        addBankLine(bankRecord(line, 'private', decision.note, [entry.id]));
      } else if (decision.action === 'expense' && line.amount < 0) {
        const src = `${line.key}:exp`;
        let entry = existing(src);
        if (!entry) {
          entry = expenseEntry({ date: line.date, party: decision.party || line.name || 'Onbekend', desc: line.desc || line.name, amount: -line.amount, vatRate: kor ? 0 : 21, cat: decision.cat, src });
          addEntry(entry);
          if (decision.receipt && linkReceipt(data, decision.receipt, entry.id)) created.receipts += 1;
        }
        addBankLine(bankRecord(line, 'linked', decision.note, [entry.id]));
      } else {
        addBankLine(bankRecord(line, 'open', decision.note)); // not decided yet: it stays on the Bank page to be linked
      }
    }
  }
  return created;
}
