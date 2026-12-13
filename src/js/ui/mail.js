// Mailing an invoice from Lumika through the person's own Gmail (see mail/gmail.js).
//
// The window keeps what was typed in `state.mail`, so a redraw loses nothing. The Google permission pop-up must open
// straight from the click on "Versturen", so the permission is asked before anything is awaited there.

import { MAIL_LIMITS } from '../constants.js';
import { nowMs } from '../core/clock.js';
import { isInvoice } from '../domain/invoice.js';
import { defaultMail } from '../domain/mail.js';
import { invoiceModel } from '../domain/invoice.js';
import { MailError, sendGmail } from '../mail/gmail.js';
import { buildMessage, isMailAddress } from '../mail/mime.js';
import { store } from '../store/instance.js';
import { currentMailToken, loginGmail, mailTokenValid, preloadGoogle } from '../vault/google-auth.js';
import { invoiceFile } from './invoices.js';
import { render } from './render.js';
import { finish } from './submit.js';
import { state } from './state.js';

const findInvoice = (id) => store.data.entries.find((e) => e.id === id && isInvoice(e));

/** What the person typed in the window, kept in the state (called on every keystroke, no redraw). */
export function onMailField(target) {
  if (state.mail && target.dataset.mail in state.mail) state.mail[target.dataset.mail] = target.value;
}

/** Checks the window and returns the first problem in Dutch, or ''. */
function problemWith(mail) {
  if (!isMailAddress(mail.to)) return 'Vul een geldig e-mailadres in van je klant, bijvoorbeeld naam@bedrijf.nl. Je kunt één adres invullen.';
  if (mail.subject.trim() === '') return 'Vul een onderwerp in.';
  if (mail.subject.length > MAIL_LIMITS.subject) return `Het onderwerp is te lang (maximaal ${MAIL_LIMITS.subject} tekens).`;
  if (mail.body.length > MAIL_LIMITS.body) return `Het bericht is te lang (maximaal ${MAIL_LIMITS.body} tekens).`;
  return '';
}

async function deliver(mail) {
  const entry = findInvoice(mail.id);
  const file = invoiceFile(mail.id);
  if (!entry || !file) throw new MailError('failed', 'Deze factuur bestaat niet meer.');
  if (file.bytes.length > MAIL_LIMITS.attachmentBytes) throw new MailError('failed', 'De factuur is te groot om te mailen. Sla de PDF op en stuur hem zelf.');
  const token = currentMailToken();
  if (!token) throw new MailError('auth', 'Je toestemming bij Google is verlopen. Klik nogmaals op Versturen.');
  const message = buildMessage({ to: mail.to, subject: mail.subject.trim(), body: mail.body, attachment: { name: file.name, bytes: file.bytes, type: 'application/pdf' } });
  await sendGmail({ token, message });
  // Only now, after Gmail accepted the message, the invoice is marked as sent.
  entry.invoice.sentAt = nowMs();
  return entry;
}

export const MAIL_ACTIONS = {
  'inv-mail': (id) => {
    const entry = findInvoice(id);
    if (!entry) return;
    preloadGoogle(); // so the permission pop-up can open at once when the person clicks "Versturen"
    state.mail = { id, ...defaultMail(invoiceModel(store.data, entry)), busy: false, error: '' };
    render();
    document.querySelector('[data-mail=to]')?.focus();
  },
  'mail-close': () => {
    if (state.mail?.busy) return; // a message is on its way: wait for the answer
    state.mail = null;
    render();
  },
  'mail-send': () => {
    const mail = state.mail;
    if (!mail || mail.busy) return;
    mail.error = problemWith(mail);
    if (mail.error) {
      render();
      return;
    }
    // The permission pop-up opens here, straight from the click (nothing is awaited before this line).
    const ready = mailTokenValid() ? Promise.resolve() : loginGmail();
    mail.busy = true;
    render();
    ready
      .then(() => deliver(mail))
      .then(() => {
        state.mail = null;
        finish(`Factuur verstuurd naar ${mail.to.trim()}`);
      })
      .catch((error) => {
        mail.busy = false;
        mail.error = error?.message || 'Versturen is niet gelukt. De factuur is niet verstuurd.';
        render();
      });
  },
};
