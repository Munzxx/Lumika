// Sending one message through the Gmail API (users.messages.send). Lumika only has the permission to send:
// it cannot read the mailbox. The message goes out from the person's own address and also lands in their "Verzonden" folder.
//
// `fetchImpl` is injectable so tests can run without a network.

import { base64Url } from './mime.js';

const ENDPOINT = 'https://gmail.googleapis.com/gmail/v1/users/me/messages/send';

export class MailError extends Error {
  /** @param {'offline'|'auth'|'api-off'|'denied'|'limit'|'rejected'|'failed'} code */
  constructor(code, message) {
    super(message);
    this.name = 'MailError';
    this.code = code;
  }
}

async function problemOf(response) {
  try {
    const body = await response.json();
    return { status: String(body?.error?.status ?? ''), reason: String(body?.error?.errors?.[0]?.reason ?? ''), message: String(body?.error?.message ?? '') };
  } catch {
    return { status: '', reason: '', message: '' };
  }
}

/**
 * @param {{token: string, message: string, fetchImpl?: typeof fetch}} args `message` is the complete text from buildMessage
 * @returns {Promise<{id: string}>}
 */
export async function sendGmail({ token, message, fetchImpl = (...args) => globalThis.fetch(...args) }) {
  let response;
  try {
    response = await fetchImpl(ENDPOINT, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ raw: base64Url(message) }),
    });
  } catch {
    throw new MailError('offline', 'Geen verbinding met Gmail. Controleer je internet en probeer het opnieuw. De factuur is niet verstuurd.');
  }
  if (response.ok) {
    const sent = await response.json().catch(() => ({}));
    return { id: String(sent.id ?? '') };
  }
  if (response.status === 401) throw new MailError('auth', 'Je toestemming bij Google is verlopen. Klik nogmaals op Versturen en geef toestemming.');
  const problem = await problemOf(response);
  if (response.status === 403 && (problem.reason === 'accessNotConfigured' || /has not been used|is disabled|not enabled/i.test(problem.message))) {
    throw new MailError('api-off', 'De Gmail API staat nog niet aan in je Google Cloud-project. Zet die aan onder API\'s en services → Bibliotheek → Gmail API.');
  }
  if (response.status === 403 && (problem.reason === 'rateLimitExceeded' || problem.reason === 'userRateLimitExceeded' || problem.reason === 'dailyLimitExceeded')) {
    throw new MailError('limit', 'Je hebt de verzendlimiet van Gmail bereikt. Probeer het later opnieuw.');
  }
  if (response.status === 403) throw new MailError('denied', 'Google geeft Lumika geen toestemming om te mailen. Probeer het opnieuw en geef toestemming, of stuur de factuur als PDF.');
  if (response.status === 429) throw new MailError('limit', 'Je hebt de verzendlimiet van Gmail bereikt. Probeer het later opnieuw.');
  if (response.status === 400 || response.status === 413) throw new MailError('rejected', 'Gmail wilde dit bericht niet versturen. Controleer het e-mailadres en de tekst.');
  throw new MailError('failed', `Gmail gaf een fout (${response.status}). De factuur is niet verstuurd.`);
}
