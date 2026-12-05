// Display preferences of the dashboard in this browser: which widgets are switched off and which groups are
// opened or closed. Not part of the bookkeeping data and not in a back-up. Storing the hidden widgets (not the
// shown ones) means a widget added in a later version appears by itself. Groups store only what the person
// changed; a group they never touched keeps its default.

const KEY = 'lumika-dashboard';
let memory = { hidden: [], groups: {} };

function read() {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      const hidden = Array.isArray(parsed?.hidden) ? parsed.hidden.filter((id) => typeof id === 'string') : [];
      const groups = {};
      if (parsed?.groups && typeof parsed.groups === 'object') {
        for (const [id, open] of Object.entries(parsed.groups)) if (typeof open === 'boolean') groups[id] = open;
      }
      return { hidden, groups };
    }
  } catch {
    // storage unavailable or damaged: use what is in memory
  }
  return memory;
}

function write(prefs) {
  memory = prefs;
  try {
    localStorage.setItem(KEY, JSON.stringify(prefs));
  } catch {
    // kept in memory until the page closes
  }
}

export const loadHidden = () => read().hidden;
export const saveHidden = (hidden) => write({ ...read(), hidden });
/** Open (true) or closed (false) per group id, only for groups the person changed. */
export const loadGroups = () => read().groups;
export const saveGroups = (groups) => write({ ...read(), groups });
