// The page's side of the assistant: which models are offered, how the engine file is loaded, and how what goes wrong
// is told in plain Dutch. The engine itself (WebLLM) is in its own file, dist/ai/engine.js, and is only fetched when the person
// turns the assistant on. It runs on this device; see src/ai/engine.js.

/**
 * The models on offer: names of prebuilt WebLLM models. `gpu` is the graphics memory WebLLM says a model needs, `download`
 * is a rough size (the models are 4-bit, so about 0.6 GB per billion parameters). Both are shown as "ongeveer".
 */
export const MODELS = [
  { id: 'Qwen2.5-1.5B-Instruct-q4f16_1-MLC', label: 'Klein', gpu: '1,6 GB', download: '1 GB', note: 'Sneller en lichter, maar maakt meer fouten.' },
  { id: 'Qwen2.5-3B-Instruct-q4f16_1-MLC', label: 'Beter', gpu: '2,5 GB', download: '2 GB', note: 'Nauwkeuriger, maar langzamer en zwaarder voor je apparaat.' },
];
export const DEFAULT_MODEL = MODELS[0].id;
export const modelById = (id) => MODELS.find((m) => m.id === id) ?? MODELS[0];

/** Address of the engine file: next to the page, in the folder `ai`. */
export const engineUrl = () => new URL('ai/engine.js', location.href).href;

let host = null;

/** Loads the engine file once. Rejects with an Error whose `code` is 'host-missing' when the file is not there (the demo, an old copy). */
export async function loadHost() {
  if (host) return host;
  try {
    host = await import(/* @vite-ignore */ engineUrl());
  } catch (error) {
    const failure = new Error('De bestanden van de assistent konden niet worden geladen.');
    failure.code = 'host-missing';
    failure.cause = error;
    throw failure;
  }
  return host;
}

/** Forgets the loaded engine file (for tests). */
export const resetHost = () => {
  host = null;
};

/** Host names of what the browser's security rules blocked, while `watch()` is running. Never includes the path or query. */
export function watchBlocked() {
  const blocked = new Set();
  const listener = (event) => {
    try {
      const url = new URL(event.blockedURI);
      blocked.add(`${url.host} (${event.violatedDirective})`);
    } catch {
      if (event.blockedURI) blocked.add(`${String(event.blockedURI).slice(0, 20)} (${event.violatedDirective})`);
    }
  };
  document.addEventListener('securitypolicyviolation', listener);
  return { list: () => [...blocked], stop: () => document.removeEventListener('securitypolicyviolation', listener) };
}

const REASONS = {
  'no-webgpu': 'Deze browser biedt geen WebGPU. Probeer Chrome of Edge op een computer, of een recente Safari.',
  'no-adapter': 'Je browser heeft geen grafische chip gevonden die de assistent kan gebruiken.',
};
export const unsupportedMessage = (reason) => REASONS[reason] ?? REASONS['no-webgpu'];

/** A short Dutch explanation of a failure while loading or asking. `blocked` is the list from watchBlocked(). */
export function failureMessage(error, blocked = []) {
  const text = String(error?.message ?? error ?? '');
  if (error?.code === 'host-missing') return 'De assistent is hier niet beschikbaar. Hij werkt alleen in de echte Lumika-app, niet in de demo.';
  if (blocked.length) return `De beveiliging van Lumika blokkeerde een verbinding: ${blocked.join(', ')}. Stuur me deze regel, dan zet ik hem goed.`;
  if (/quota|storage|space/i.test(text)) return 'Er is niet genoeg opslagruimte in je browser voor het model. Maak ruimte vrij of kies het kleine model.';
  if (/out of memory|memory|device.?lost|OOM/i.test(text)) return 'Je apparaat heeft te weinig geheugen voor dit model. Kies het kleine model of sluit andere tabbladen.';
  if (/network|fetch|failed to load|load failed|offline/i.test(text)) return 'Het model kon niet worden opgehaald. Controleer je internetverbinding en probeer het opnieuw.';
  return 'De assistent gaf een fout. Probeer het opnieuw, of kies het kleine model.';
}
