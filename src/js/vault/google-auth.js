// Signing in to Google for the vault (Google Identity Services, token model). The sign-in opens a pop-up and
// gives a token that lasts about an hour. The token lives only in memory: after a reload the person signs in
// again, which on a phone or PC that is already signed in to Google takes a tap.
//
// The pop-up only opens straight from a tap or click. So the script is loaded in advance, and `loginGoogle`
// must be called before anything is awaited in the click handler.

import { GOOGLE_CLIENT_ID, GOOGLE_DRIVE_SCOPE } from '../constants.js';
import { StorageError } from './storage/errors.js';

const SCRIPT_URL = 'https://accounts.google.com/gsi/client';
const SAFETY_MS = 60_000; // treat a token as expired a minute early

const auth = { token: null, expires: 0, script: null };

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
export const tokenValid = () => auth.token !== null && Date.now() < auth.expires - SAFETY_MS;

/** Used by the Drive storage before every request. */
export function currentToken() {
  if (!tokenValid()) throw new StorageError('auth', 'Je bent uitgelogd bij Google. Log opnieuw in.');
  return auth.token;
}

/** Forgets the token (when the vault is locked). */
export function forgetToken() {
  auth.token = null;
  auth.expires = 0;
}

/** Must be called directly from a tap or click. Resolves when the person has signed in. */
export function loginGoogle() {
  if (!googleReady()) {
    return Promise.reject(new StorageError('offline', 'Het inlogscript van Google is nog niet geladen. Controleer je verbinding en probeer het over een paar seconden opnieuw.'));
  }
  return new Promise((resolve, reject) => {
    const client = globalThis.google.accounts.oauth2.initTokenClient({
      client_id: GOOGLE_CLIENT_ID,
      scope: GOOGLE_DRIVE_SCOPE,
      callback: (response) => {
        if (response.error || !response.access_token) {
          reject(new StorageError('auth', 'Inloggen bij Google is niet gelukt.'));
          return;
        }
        if (!String(response.scope ?? '').includes(GOOGLE_DRIVE_SCOPE)) {
          reject(new StorageError('denied', 'Lumika kreeg van Google geen toestemming om de kluis te bewaren. Geef die toestemming bij het inloggen.'));
          return;
        }
        auth.token = response.access_token;
        auth.expires = Date.now() + Number(response.expires_in) * 1000;
        resolve();
      },
      error_callback: (error) => reject(new StorageError('auth', error?.type === 'popup_closed' ? 'Het inlogvenster is gesloten voordat je was ingelogd.' : 'Inloggen bij Google is niet gelukt.')),
    });
    client.requestAccessToken({ prompt: '' });
  });
}
