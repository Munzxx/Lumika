// What needs the person's attention: shown on the dashboard and in the bell at the top.

import { BACKUP_REMINDER_DAYS, KOR_LIMIT_CENTS } from '../../constants.js';
import { yearOf } from '../../core/dates.js';
import { formatMoney } from '../../core/money.js';
import { daysSince, grossOf, isOverdue, openInvoices } from '../../domain/ledger.js';
import { expenseAmounts } from '../../domain/vat.js';

/** Things that need the person's attention, most urgent first. `text` and `action` are trusted HTML built here. */
export function attentionItems(ctx) {
  const { data, calc } = ctx;
  const items = [];
  const open = openInvoices(data);
  const late = open.filter((e) => isOverdue(e, ctx.today));
  if (late.length) {
    items.push({
      level: 'bad',
      text: `${late.length}${late.length === 1 ? ' factuur is' : ' facturen zijn'} te laat betaald, samen ${formatMoney(grossOf(late, ctx.kor))}`,
      action: '<button class="link" type="button" data-act="goto-open">Bekijk open facturen</button>',
    });
  }
  const missing = calc.exp.filter((e) => !e.receipt).length;
  if (missing) {
    items.push({
      level: 'warn',
      text: `${missing}${missing === 1 ? ' uitgave heeft' : ' uitgaven hebben'} geen bon of factuur in ${calc.year}`,
      action: '<a class="link" href="#uitgaven">Naar uitgaven</a>',
    });
  }
  const openLines = data.bankLines.filter((l) => l.status === 'open').length;
  if (openLines) {
    items.push({
      level: 'info',
      text: `${openLines} ${openLines === 1 ? 'banktransactie is' : 'banktransacties zijn'} nog niet gekoppeld.`,
      action: '<a class="link" href="#bank">Naar bank</a>',
    });
  }
  const openReceipts = ctx.data.receipts.filter((r) => !r.entryId).length;
  if (openReceipts) {
    items.push({
      level: 'info',
      text: `${openReceipts} ${openReceipts === 1 ? 'bon is' : 'bonnen zijn'} nog niet gekoppeld aan een uitgave of afschrijving.`,
      action: '<a class="link" href="#bonnen">Naar bonnen</a>',
    });
  }
  const foreign = calc.exp.filter((e) => e.foreign);
  if (foreign.length) {
    const total = foreign.reduce((sum, e) => sum + expenseAmounts(e, ctx.kor).gross, 0);
    items.push({
      level: 'warn',
      text: `${foreign.length}${foreign.length === 1 ? ' uitgave is' : ' uitgaven zijn'} van een buitenlandse leverancier, samen ${formatMoney(total)}. Bij diensten uit het buitenland kan btw verlegd zijn. Lumika rekent die btw niet uit; laat dit controleren.`,
      action: '<a class="link" href="#uitgaven">Naar uitgaven</a>',
    });
  }
  if (ctx.kor && calc.year === yearOf(ctx.today)) {
    const pct = (calc.turnover / KOR_LIMIT_CENTS) * 100;
    if (pct >= 75) {
      items.push({
        level: pct > 100 ? 'bad' : 'warn',
        text: pct > 100 ? 'Je omzet is boven de KOR-grens van € 20.000 uitgekomen' : `Je omzet nadert de KOR-grens van € 20.000 (${Math.round(pct)}%)`,
        action: '',
      });
    }
  }
  if (data.entries.length && !data.demo) {
    const age = daysSince(data.company.lastBackup, ctx.nowMs);
    const backup = '<button class="link" type="button" data-act="backup">Maak een back-up</button>';
    if (age === null) items.push({ level: 'warn', text: 'Je hebt nog geen back-up gemaakt. Je gegevens staan alleen in deze browser.', action: backup });
    else if (age > BACKUP_REMINDER_DAYS) items.push({ level: 'warn', text: `Je laatste back-up is ${age} dagen oud.`, action: backup });
  }
  return items;
}

export function attentionList(items) {
  if (!items.length) return '<p class="allgood">Er is niets dat aandacht nodig heeft.</p>';
  return `<ul class="attn">${items
    .map((i) => `<li><span class="dot${i.level === 'bad' ? ' bad' : ''}"></span><span class="t">${i.text}</span>${i.action}</li>`)
    .join('')}</ul>`;
}

