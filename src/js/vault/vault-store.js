// Ties a vault location (see storage/memory.js for the contract) to the encryption in vault.js.
// It remembers which version of the file this device last saw, and refuses to overwrite anything else.

import { changePassword, createVault, readVaultFile, reloadVault, renewRecoveryKey, saveVault, unlockVault, VaultError } from './vault.js';

export class VaultStore {
  /** `lastSeenRev` is the highest revision this device has ever opened; it lets a step back in time be noticed. */
  constructor(storage, { lastSeenRev = 0 } = {}) {
    this.storage = storage;
    this.lastSeenRev = lastSeenRev;
    this.session = null;
    this.version = null;
  }

  get unlocked() {
    return this.session !== null;
  }

  /** True when a vault file already exists at this location. */
  async exists() {
    const found = await this.storage.read();
    return found !== null && readVaultFile(found.text) !== null;
  }

  /** Creates a new vault in an empty location. Refuses to replace a vault that is already there. */
  async create({ password, data, iterations }) {
    const { file, session, recoveryKey } = await createVault({ password, data, iterations });
    const { version } = await this.storage.write(JSON.stringify(file), null);
    this.session = session;
    this.version = version;
    this.lastSeenRev = Math.max(this.lastSeenRev, session.rev);
    return { recoveryKey };
  }

  /** Opens the vault with a password or a recovery key. Returns { data, rolledBack }. */
  async open(credentials) {
    const found = await this.storage.read();
    if (!found) throw new VaultError('bad-format', 'Hier staat nog geen Lumika-kluis.');
    const { data, session } = await unlockVault(found.text, credentials);
    const rolledBack = session.rev < this.lastSeenRev;
    this.session = session;
    this.version = found.version;
    this.lastSeenRev = Math.max(this.lastSeenRev, session.rev);
    return { data, rolledBack };
  }

  /** Saves new data. Throws ConflictError when the file changed elsewhere; then nothing has been written. */
  async save(data) {
    if (!this.session) throw new VaultError('locked', 'De kluis is vergrendeld.');
    const { file, session } = await saveVault(this.session, data);
    const { version } = await this.storage.write(JSON.stringify(file), this.version);
    this.session = session;
    this.version = version;
    this.lastSeenRev = Math.max(this.lastSeenRev, session.rev);
  }

  /** Checks a password against the file without changing anything (before a password change). */
  async verifyPassword(password) {
    const found = await this.storage.read();
    if (!found) throw new VaultError('bad-format', 'Hier staat geen Lumika-kluis meer.');
    await unlockVault(found.text, { password });
    return true;
  }

  /** Reads the file again with the key in memory, after another device saved. Returns { data, rolledBack }. */
  async reload() {
    if (!this.session) throw new VaultError('locked', 'De kluis is vergrendeld.');
    const found = await this.storage.read();
    if (!found) throw new VaultError('bad-format', 'Hier staat geen Lumika-kluis meer.');
    const { data, session } = await reloadVault(this.session, found.text);
    const rolledBack = session.rev < this.lastSeenRev;
    this.session = session;
    this.version = found.version;
    this.lastSeenRev = Math.max(this.lastSeenRev, session.rev);
    return { data, rolledBack };
  }

  async writeBuilt({ file, session }) {
    const { version } = await this.storage.write(JSON.stringify(file), this.version);
    this.session = session;
    this.version = version;
    this.lastSeenRev = Math.max(this.lastSeenRev, session.rev);
  }

  /** New password; the data is saved along with it. Throws ConflictError when the file changed elsewhere. */
  async changePassword(newPassword, data, iterations) {
    if (!this.session) throw new VaultError('locked', 'De kluis is vergrendeld.');
    await this.writeBuilt(await changePassword(this.session, data, newPassword, iterations));
  }

  /** A new recovery key replaces the old one. Returns the new key; show it once. */
  async renewRecoveryKey(data) {
    if (!this.session) throw new VaultError('locked', 'De kluis is vergrendeld.');
    const built = await renewRecoveryKey(this.session, data);
    await this.writeBuilt(built);
    return built.recoveryKey;
  }

  /** Forgets the keys in memory. */
  lock() {
    this.session = null;
    this.version = null;
  }
}

