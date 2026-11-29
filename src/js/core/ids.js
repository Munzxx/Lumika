/** Random id made of hex characters only, so it is safe in HTML attributes and URLs. */
export function newId() {
  const bytes = new Uint8Array(8);
  globalThis.crypto.getRandomValues(bytes);
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

/** Ids accepted when reading stored data. Also guards against markup in ids from a restored backup. */
export const ID_PATTERN = /^[A-Za-z0-9_-]{1,80}$/;
