// The link with the bank, kept apart from the bookkeeping data on purpose: it holds secrets (the bunq API
// key and the private key that signs requests). It is never part of the data, a back-up or a CSV export.
// It lives in this browser only. Disconnecting removes it.

const KEY = 'lumika-bank-link';
let memory = null; // used when the browser refuses storage, so the link still works until the page closes

const isText = (value) => typeof value === 'string' && value !== '';

function valid(link) {
  return Boolean(link) && isText(link.proxy) && isText(link.apiKey) && isText(link.privateKey) && isText(link.installationToken) && Array.isArray(link.accounts);
}

/** @returns {{proxy: string, apiKey: string, privateKey: string, installationToken: string, accounts: object[], accountId: number|null, lastFetch: string} | null} */
export function loadLink() {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const link = JSON.parse(raw);
      if (valid(link)) return link;
    }
  } catch {
    // storage unavailable or damaged: fall back to memory
  }
  return valid(memory) ? memory : null;
}

export function saveLink(link) {
  memory = link;
  try {
    localStorage.setItem(KEY, JSON.stringify(link));
  } catch {
    // kept in memory only
  }
}

export function clearLink() {
  memory = null;
  try {
    localStorage.removeItem(KEY);
  } catch {
    // nothing to remove
  }
}
