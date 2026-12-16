// The text of the mail that goes with an invoice. Pure: the person can change all of it before sending.

import { formatDate } from '../core/dates.js';
import { formatMoney } from '../core/money.js';
import { paymentText, templateValues } from './invoice.js';
import { fillTemplate } from './templates.js';

/** Subject and body for an invoice (see invoiceModel), and the address of the customer when known. */
export function defaultMail(model) {
  const { mailSubject, mailBody } = model.texts ?? {};
  if (mailSubject || mailBody) return customMail(model, mailSubject, mailBody);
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

/** The mail with the standard texts of the settings; what is not set there falls back to the built-in text. */
function customMail(model, subjectTemplate, bodyTemplate) {
  const values = { ...templateValues(model, formatDate), betaaltekst: paymentText(model, formatDate, { inMail: true }) };
  const seller = model.seller.name;
  const subject = subjectTemplate ? fillTemplate(subjectTemplate, values) : seller ? `Factuur ${model.number} van ${seller}` : `Factuur ${model.number}`;
  const body = bodyTemplate
    ? fillTemplate(bodyTemplate, values)
    : [`Beste ${model.buyer.name},`, '', `Hierbij ontvangt u factuur ${model.number} van ${formatDate(model.date)} voor een bedrag van ${formatMoney(model.totals.gross)}. De factuur zit als PDF in de bijlage.`, '', values.betaaltekst, '', 'Met vriendelijke groet,', seller].join('\n');
  return { to: model.buyer.email || '', subject: subject.trim(), body: body.trimEnd() };
}
