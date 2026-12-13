// Signing in to Google (Google Identity Services, token model). The sign-in opens a pop-up and gives a token that
// lasts about an hour. Tokens live only in memory: after a reload the person signs in again, which on a phone or PC
// that is already signed in to Google takes a tap.
//
// There are two separate tokens. The vault token (Drive, hidden app folder) is asked for when the vault opens. The mail
// token (Gmail, sending only) is asked for the first time a person mails an invoice, so nobody is asked for mail
// permission who never mails.
//
// The pop-up only opens straight from a tap or click. So the script is loaded in advance, and `loginGoogle` /
// `loginGmail` must be called before anything is awaited in the click handler.

import { GMAIL_SEND_SCOPE, GOOGLE_CLIENT_ID, GOOGLE_DRIVE_SCOPE } from '../constants.js';
import { StorageError } from './storage/errors.js';

const SCRIPT_URL = 'https://accounts.google.com/gsi/client';
const SAFETY_MS = 60_000; // treat a token as expired a minute early

const auth = { token: null, expires: 0, script: null, mail: { token: null, expires: 0 } };

/** Starts loading the Google sign-in script. Safe to call more than once. */
export function preloadGoogle() {
  if (auth.script || typeof document === 'undefined') return auth.script;
  auth.script = new Promise((resolve) => {
    const tag = document.createElement('script');
    tag.src = SCRIPT_URL;
    tag.async = true;
    tag.onload = () => resolve(true);
    tag.onerror = () => resolve(false);
    document.head.append(tag);
  });
  return auth.script;
}

export const googleReady = () => Boolean(globalThis.google?.accounts?.oauth2);
const valid = (slot) => slot.token !== null && Date.now() < slot.expires - SAFETY_MS;
export const tokenValid = () => valid(auth);
export const mailTokenValid = () => valid(auth.mail);

/** Used by the Drive storage before every request. */
export function currentToken() {
  if (!tokenValid()) throw new StorageError('auth', 'Je bent uitgelogd bij Google. Log opnieuw in.');
  return auth.token;
}

/** The token for sending mail, or null when the person has to give permission (again). */
export const currentMailToken = () => (mailTokenValid() ? auth.mail.token : null);

/** Forgets the tokens (when the vault is locked). */
export function forgetToken() {
  auth.token = null;
  auth.expires = 0;
  auth.mail = { token: null, expires: 0 };
}

/**
 * Asks Google for a token for one scope and stores it in `slot`. `messages` are the Dutch texts for a refusal.
 * Must be called directly from a tap or click.
 */
function requestToken(slot, scope, messages) {
  if (!googleReady()) {
    return Promise.reject(new StorageError('offline', 'Het inlogscript van Google is nog niet geladen. Controleer je verbinding en probeer het over een paar seconden opnieuw.'));
  }
  return new Promise((resolve, reject) => {
    const client = globalThis.google.accounts.oauth2.initTokenClient({
      client_id: GOOGLE_CLIENT_ID,
      scope,
      callback: (response) => {
        if (response.error || !response.access_token) {
          reject(new StorageError(response.error === 'access_denied' ? 'denied' : 'auth', response.error === 'access_denied' ? messages.denied : 'Inloggen bij Google is niet gelukt.'));
          return;
        }
        // The consent screen lets a person untick a permission: check that this one was really given.
        if (!String(response.scope ?? '').split(' ').includes(scope)) {
          reject(new StorageError('denied', messages.denied));
          return;
        }
        slot.token = response.access_token;
        slot.expires = Date.now() + Number(response.expires_in) * 1000;
        resolve();
      },
      error_callback: (error) => reject(new StorageError('auth', error?.type === 'popup_closed' ? 'Het inlogvenster is gesloten voordat je was ingelogd.' : 'Inloggen bij Google is niet gelukt.')),
    });
    client.requestAccessToken({ prompt: '' });
  });
}

/** Must be called directly from a tap or click. Resolves when the person has signed in. */
export function loginGoogle() {
  return requestToken(auth, GOOGLE_DRIVE_SCOPE, {
    denied: 'Lumika kreeg van Google geen toestemming om de kluis te bewaren. Geef die toestemming bij het inloggen.',
  });
}

/** Must be called directly from a tap or click. Resolves when the person has allowed Lumika to send mail. */
export function loginGmail() {
  return requestToken(auth.mail, GMAIL_SEND_SCOPE, {
    denied: 'Lumika kreeg van Google geen toestemming om e-mail te versturen. Geef die toestemming in het venster van Google, of stuur de factuur als PDF.',
  });
}
