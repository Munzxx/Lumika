// A fake of Google Apps Script that runs the real worker/apps-script/Code.gs. Google's services are replaced by small
// stand-ins: ContentService gives a text answer, UrlFetchApp (which works synchronously in Apps Script) asks the made-up
// Moneybird. `fetchImpl` behaves like the browser: it POSTs to the web-app address and reads the text that comes back.

import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

export const SCRIPT_URL = 'https://script.google.com/macros/s/AKfycbTEST0123456789abcdef/exec';

const CODE = readFileSync(new URL('../../worker/apps-script/Code.gs', import.meta.url), 'utf8');

/** @param {{answer: Function}} mock the made-up Moneybird (tests/helpers/mock-moneybird.js) */
export function fakeAppsScript(mock, { failWith } = {}) {
  const upstream = []; // every call the script made to "moneybird.com"
  const posted = []; // every request the browser made to the script
  const ContentService = {
    MimeType: { JSON: 'application/json' },
    createTextOutput: (text) => ({ text, mimeType: '', setMimeType(type) { this.mimeType = type; return this; } }),
  };
  const UrlFetchApp = {
    fetch(address, options) {
      upstream.push({ address, options });
      if (failWith) throw new Error(failWith);
      const headers = Object.fromEntries(Object.entries(options.headers ?? {}).map(([k, v]) => [k.toLowerCase(), v]));
      const result = mock.answer(String(options.method).toUpperCase(), address, headers);
      return {
        getResponseCode: () => result.status,
        getContentText: () => JSON.stringify(result.body),
        getHeaders: () => result.headers,
      };
    },
  };
  const sandbox = { ContentService, UrlFetchApp };
  runInNewContext(CODE, sandbox);

  /** What a browser does with `fetch(address, init)` for the web-app address. */
  async function fetchImpl(address, init = {}) {
    if (String(address) !== SCRIPT_URL) throw new TypeError('Failed to fetch');
    posted.push({ method: init.method, headers: init.headers, credentials: init.credentials, body: init.body });
    const output = init.method === 'POST' ? sandbox.doPost({ postData: { contents: String(init.body ?? '') } }) : sandbox.doGet();
    return new Response(output.text, { status: 200, headers: { 'Content-Type': output.mimeType } });
  }

  return { fetchImpl, upstream, posted, doPost: (contents) => sandbox.doPost({ postData: { contents } }), doGet: () => sandbox.doGet() };
}
