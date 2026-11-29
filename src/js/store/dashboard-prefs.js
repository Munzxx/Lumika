// Which dashboard widgets the person switched off. A display preference of this browser only: it is
// not part of the bookkeeping data and not in a back-up. Storing the hidden ones (not the shown ones)
// means a widget added in a later version appears by itself.

const KEY = 'lumika-dashboard';
let memory = [];

export function loadHidden() {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed?.hidden)) return parsed.hidden.filter((id) => typeof id === 'string');
    }
  } catch {
    // storage unavailable or damaged: use what is in memory
  }
  return memory;
}

export function saveHidden(hidden) {
  memory = hidden;
  try {
    localStorage.setItem(KEY, JSON.stringify({ hidden }));
  } catch {
    // kept in memory until the page closes
  }
}
