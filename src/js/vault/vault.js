// The encrypted vault: one file that holds all bookkeeping data.
//
// Design
//  - A random 256-bit data key encrypts the data (AES-256-GCM). The data key never changes, so changing
//    the password does not re-encrypt the data.
//  - The data key is stored twice, each copy wrapped (encrypted) by a different key: a key derived from the
//    password, and the recovery key that is shown once when the vault is created.
//  - Everything that is not secret (format, vault id, key-derivation settings, revision) is in the clear
//    but is bound to the ciphertext as additional authenticated data, so changing it makes opening fail.
//  - Key derivation here is PBKDF2-SHA256 because it is built into every browser. The file names the method,
//    so a stronger one (Argon2id) can be added later without breaking old files.
//
// What this cannot do: stop someone with access to the file from replacing it with an older, valid copy of
// the same vault. `rev` is there so the app can notice a revision that goes backwards.

import { fromBase64Url, fromRecoveryText, fromUtf8, toBase64Url, toRecoveryText, utf8 } from './encoding.js';

export const VAULT_FORMAT = 'lumika-vault';
export const VAULT_VERSION = 1;
export const DEFAULT_ITERATIONS = 600_000; // OWASP's figure for PBKDF2-HMAC-SHA256
export const MIN_PASSWORD_LENGTH = 12;

const MIN_ITERATIONS = 1_000; // accepted when reading; only tests create files this low
const MAX_ITERATIONS = 5_000_000; // a crafted file must not be able to freeze the browser
const SLOT_TYPES = ['password', 'recovery'];

/** `code` is stable for the interface: 'weak-password', 'bad-format', 'unsupported', 'wrong-key', 'bad-recovery-key'. */
export class VaultError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'VaultError';
    this.code = code;
  }
}

const subtle = () => globalThis.crypto.subtle;
const randomBytes = (length) => globalThis.crypto.getRandomValues(new Uint8Array(length));

/** Typing the same password on a phone and on a PC can give different Unicode forms; NFKC makes them equal. */
const normalizePassword = (password) => String(password).normalize('NFKC');

export function passwordIssues(password) {
  const issues = [];
  if (normalizePassword(password).length < MIN_PASSWORD_LENGTH) issues.push(`Gebruik minstens ${MIN_PASSWORD_LENGTH} tekens.`);
  return issues;
}

// ---------------------------------------------------------------------------------------------
// Keys

async function passwordKey(password, kdf) {
  const material = await subtle().importKey('raw', utf8(normalizePassword(password)), 'PBKDF2', false, ['deriveKey']);
  return subtle().deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt: fromBase64Url(kdf.salt), iterations: kdf.iterations },
    material,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

const recoveryKey = (bytes) => subtle().importKey('raw', bytes, 'AES-GCM', false, ['encrypt', 'decrypt']);

/** Extractable only because it must be wrapped again when the password changes; it lives in memory only. */
const newDataKey = () => subtle().generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt']);
const importDataKey = (bytes) => subtle().importKey('raw', bytes, 'AES-GCM', true, ['encrypt', 'decrypt']);

const wrapAad = (vaultId, type) => utf8(`${VAULT_FORMAT}|${VAULT_VERSION}|${vaultId}|wrap|${type}`);
const payloadAad = (vaultId, rev) => utf8(`${VAULT_FORMAT}|${VAULT_VERSION}|${vaultId}|payload|${rev}`);

async function seal(key, bytes, aad) {
  const iv = randomBytes(12); // a fresh random nonce for every encryption
  const sealed = new Uint8Array(await subtle().encrypt({ name: 'AES-GCM', iv, additionalData: aad }, key, bytes));
  return { iv: toBase64Url(iv), ct: toBase64Url(sealed) };
}

async function open(key, box, aad) {
  try {
    return new Uint8Array(await subtle().decrypt({ name: 'AES-GCM', iv: fromBase64Url(box.iv), additionalData: aad }, key, fromBase64Url(box.ct)));
  } catch {
    throw new VaultError('wrong-key', 'Het wachtwoord of de herstelcode klopt niet, of het bestand is beschadigd.');
  }
}

async function wrapDataKey(dataKey, wrappingKey, vaultId, type) {
  const raw = new Uint8Array(await subtle().exportKey('raw', dataKey));
  return { type, ...(await seal(wrappingKey, raw, wrapAad(vaultId, type))) };
}

// ---------------------------------------------------------------------------------------------
// Reading a file

/** Checks the outer shape of a vault file and returns it as an object. Does not decrypt anything. */
export function readVaultFile(input) {
  let file = input;
  if (typeof input === 'string') {
    try {
      file = JSON.parse(input);
    } catch {
      throw new VaultError('bad-format', 'Dit is geen Lumika-kluisbestand.');
    }
  }
  const bad = (why) => new VaultError('bad-format', `Dit is geen geldig Lumika-kluisbestand (${why}).`);
  if (!file || typeof file !== 'object' || file.format !== VAULT_FORMAT) throw new VaultError('bad-format', 'Dit is geen Lumika-kluisbestand.');
  if (!Number.isInteger(file.v) || file.v < 1) throw bad('versie');
  if (file.v > VAULT_VERSION) throw new VaultError('unsupported', 'Dit bestand komt van een nieuwere versie van Lumika. Werk Lumika eerst bij.');
  if (typeof file.vaultId !== 'string' || !/^[A-Za-z0-9_-]{16,64}$/.test(file.vaultId)) throw bad('kluis-id');
  if (!Number.isInteger(file.rev) || file.rev < 1) throw bad('revisie');
  const kdf = file.kdf;
  if (!kdf || kdf.name !== 'pbkdf2-sha256' || !Number.isInteger(kdf.iterations) || kdf.iterations < MIN_ITERATIONS || kdf.iterations > MAX_ITERATIONS || typeof kdf.salt !== 'string') {
    throw bad('sleutelafleiding');
  }
  if (!Array.isArray(file.slots) || file.slots.some((s) => !s || !SLOT_TYPES.includes(s.type) || typeof s.iv !== 'string' || typeof s.ct !== 'string')) throw bad('sleutelvakken');
  if (!file.payload || typeof file.payload.iv !== 'string' || typeof file.payload.ct !== 'string') throw bad('gegevens');
  return file;
}

/**
 * Opens a vault with the password or the recovery key. Returns { data, session }.
 * The session holds the data key in memory and is what saveVault, changePassword and renewRecoveryKey need.
 */
export async function unlockVault(input, { password, recovery }) {
  const file = readVaultFile(input);
  let slotType;
  let wrappingKey;
  if (recovery !== undefined) {
    slotType = 'recovery';
    let bytes;
    try {
      bytes = fromRecoveryText(recovery);
    } catch {
      throw new VaultError('bad-recovery-key', 'Deze herstelcode heeft niet de juiste vorm. Controleer of je alle 52 tekens hebt overgenomen.');
    }
    wrappingKey = await recoveryKey(bytes);
  } else {
    slotType = 'password';
    wrappingKey = await passwordKey(password ?? '', file.kdf);
  }
  const slot = file.slots.find((s) => s.type === slotType);
  if (!slot) throw new VaultError('wrong-key', 'Dit bestand heeft geen sleutelvak voor deze manier van openen.');
  const dataKey = await importDataKey(await open(wrappingKey, slot, wrapAad(file.vaultId, slotType)));
  const plain = await open(dataKey, file.payload, payloadAad(file.vaultId, file.rev));
  let data;
  try {
    data = JSON.parse(fromUtf8(plain));
  } catch {
    throw new VaultError('bad-format', 'De gegevens in dit bestand zijn niet te lezen.');
  }
  return { data, session: { dataKey, vaultId: file.vaultId, rev: file.rev, kdf: file.kdf, slots: file.slots } };
}

/**
 * Reads a newer copy of the same vault with the key that is already in memory, so nobody has to type the
 * password again after a conflict. Refuses a file that belongs to another vault.
 */
export async function reloadVault(session, input) {
  const file = readVaultFile(input);
  if (file.vaultId !== session.vaultId) throw new VaultError('other-vault', 'Op deze plek staat nu een andere kluis.');
  const plain = await open(session.dataKey, file.payload, payloadAad(file.vaultId, file.rev));
  let data;
  try {
    data = JSON.parse(fromUtf8(plain));
  } catch {
    throw new VaultError('bad-format', 'De gegevens in dit bestand zijn niet te lezen.');
  }
  return { data, session: { ...session, rev: file.rev, kdf: file.kdf, slots: file.slots } };
}

// ---------------------------------------------------------------------------------------------
// Writing a file

async function buildFile(session, data) {
  const rev = session.rev + 1;
  const payload = await seal(session.dataKey, utf8(JSON.stringify(data)), payloadAad(session.vaultId, rev));
  const file = { format: VAULT_FORMAT, v: VAULT_VERSION, vaultId: session.vaultId, kdf: session.kdf, slots: session.slots, rev, payload };
  return { file, session: { ...session, rev } };
}

/** Creates a new vault. Returns { file, recoveryKey, session }; show the recovery key once and never store it. */
export async function createVault({ password, data, iterations = DEFAULT_ITERATIONS }) {
  if (passwordIssues(password).length) throw new VaultError('weak-password', passwordIssues(password)[0]);
  const vaultId = toBase64Url(randomBytes(16));
  const kdf = { name: 'pbkdf2-sha256', iterations, salt: toBase64Url(randomBytes(16)) };
  const dataKey = await newDataKey();
  const recoveryBytes = randomBytes(32);
  const slots = [
    await wrapDataKey(dataKey, await passwordKey(password, kdf), vaultId, 'password'),
    await wrapDataKey(dataKey, await recoveryKey(recoveryBytes), vaultId, 'recovery'),
  ];
  const { file, session } = await buildFile({ dataKey, vaultId, rev: 0, kdf, slots }, data);
  return { file, session, recoveryKey: toRecoveryText(recoveryBytes) };
}

/** Encrypts the data again under the same keys with a new nonce and the next revision number. */
export function saveVault(session, data) {
  return buildFile(session, data);
}

/** New password, new salt. The data and the recovery key stay as they are. Needs the data of the open vault. */
export async function changePassword(session, data, newPassword, iterations = session.kdf.iterations) {
  if (passwordIssues(newPassword).length) throw new VaultError('weak-password', passwordIssues(newPassword)[0]);
  const kdf = { name: 'pbkdf2-sha256', iterations, salt: toBase64Url(randomBytes(16)) };
  const slot = await wrapDataKey(session.dataKey, await passwordKey(newPassword, kdf), session.vaultId, 'password');
  const slots = session.slots.map((s) => (s.type === 'password' ? slot : s));
  return buildFile({ ...session, kdf, slots }, data);
}

/** Replaces the recovery key (for example after the old one was seen by someone else). Returns the new one. */
export async function renewRecoveryKey(session, data) {
  const bytes = randomBytes(32);
  const slot = await wrapDataKey(session.dataKey, await recoveryKey(bytes), session.vaultId, 'recovery');
  const slots = session.slots.map((s) => (s.type === 'recovery' ? slot : s));
  const built = await buildFile({ ...session, slots }, data);
  return { ...built, recoveryKey: toRecoveryText(bytes) };
}
