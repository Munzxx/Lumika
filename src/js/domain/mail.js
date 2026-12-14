// The text of the mail that goes with an invoice. Pure: the person can change all of it before sending.

import { formatDate } from '../core/dates.js';
import { formatMoney } from '../core/money.js';
import { paymentText } from './invoice.js';

/** Subject and body for an invoice (see invoiceModel), and the address of the customer when known. */
export function defaultMail(model) {
  const seller = model.seller.name;
  const subject = seller ? `Factuur ${model.number} van ${seller}` : `Factuur ${model.number}`;
  const body = [
    `Beste ${model.buyer.name},`,
    '',
    `Hierbij ontvangt u factuur ${model.number} van ${formatDate(model.date)} voor een bedrag van ${formatMoney(model.totals.gross)}. De factuur zit als PDF in de bijlage.`,
    '',
    paymentText(model, formatDate, { inMail: true }),
    '',
    'Met vriendelijke groet,',
    seller,
  ].join('\n').trimEnd();
  return { to: model.buyer.email || '', subject, body };
}
