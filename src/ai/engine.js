// The model engine of the assistant: the only file that touches the WebLLM library. It is bundled on its own into
// dist/ai/engine.js and loaded by the page only when the person turns the assistant on (see js/ai/client.js), so
// the app itself stays small and loads nothing from this library otherwise.
//
// It runs in the page itself, not in a worker: the page's Content-Security-Policy then also limits what this code can
// reach (a worker would only be limited by its own response headers, which a static host does not set).
// Everything runs on the device: the model files are downloaded once and kept in the browser's cache, the questions
// are answered by the graphics chip. Nothing in here sends text anywhere.

import { CreateMLCEngine, deleteModelAllInfoInCache, hasModelInCache } from '@mlc-ai/web-llm';

let engine = null;
let loadedId = '';

/** What this device can do: whether the browser offers WebGPU and a graphics adapter. Never throws. */
export async function preflight() {
  try {
    if (!('gpu' in navigator) || !navigator.gpu) return { ok: false, reason: 'no-webgpu' };
    const adapter = await navigator.gpu.requestAdapter();
    if (!adapter) return { ok: false, reason: 'no-adapter' };
    return { ok: true };
  } catch {
    return { ok: false, reason: 'no-webgpu' };
  }
}

export const isCached = (modelId) => hasModelInCache(modelId);

/** Downloads (the first time) and loads a model. `onProgress({progress: 0..1, text})` reports on the way. */
export async function load({ modelId, onProgress }) {
  if (engine && loadedId === modelId) return;
  await unload();
  engine = await CreateMLCEngine(modelId, {
    initProgressCallback: (report) => onProgress?.({ progress: Number(report.progress) || 0, text: String(report.text ?? '') }),
  });
  loadedId = modelId;
}

/**
 * One answer. With `schema` (a JSON schema as text) the engine only produces text that fits it, which is how a small
 * model is kept to the allowed categories. Returns the text of the answer.
 */
export async function complete({ system, user, schema, maxTokens = 512 }) {
  if (!engine) throw new Error('not-loaded');
  const request = {
    messages: [
      { role: 'system', content: system },
      { role: 'user', content: user },
    ],
    temperature: 0,
    max_tokens: maxTokens,
  };
  if (schema) request.response_format = { type: 'json_object', schema };
  const reply = await engine.chat.completions.create(request);
  await engine.resetChat();
  return String(reply.choices?.[0]?.message?.content ?? '');
}

/** Stops generating, for the "Stop" button. */
export function interrupt() {
  engine?.interruptGenerate();
}

export async function unload() {
  const old = engine;
  engine = null;
  loadedId = '';
  if (old) await old.unload();
}

/** Removes the downloaded model from this browser. */
export async function removeModel(modelId) {
  if (loadedId === modelId) await unload();
  await deleteModelAllInfoInCache(modelId);
}
