// The vault file as a file in a folder the person chose on the PC (File System Access API: Chrome and Edge).
// If that folder is synced by OneDrive, Dropbox or Google Drive for desktop, the file travels with it.
//
// Written through createWritable(), which stages the data and replaces the file when closed, so a crash
// halfway leaves the old file in place. The version is the last-modified time plus the size; a copy
// that rewrites the file within the same millisecond and with the same size would go unnoticed.

import { ConflictError, StorageError } from './errors.js';

const versionOf = (file) => `${file.lastModified}:${file.size}`;

export class FileHandleStorage {
  /** `handle` is a FileSystemFileHandle. */
  constructor(handle) {
    this.handle = handle;
  }

  /** After a restart the browser may ask again. Must be called from a click. Returns true when access is granted. */
  async ensurePermission() {
    const options = { mode: 'readwrite' };
    if ((await this.handle.queryPermission?.(options)) === 'granted') return true;
    return (await this.handle.requestPermission?.(options)) === 'granted';
  }

  async stat() {
    try {
      return await this.handle.getFile();
    } catch (error) {
      if (error?.name === 'NotFoundError') throw new StorageError('gone', 'Het kluisbestand staat niet meer op deze plek.');
      throw new StorageError('denied', 'Lumika mag dit bestand niet lezen. Geef opnieuw toestemming.');
    }
  }

  async read() {
    const file = await this.stat();
    if (file.size === 0) return null; // a freshly created empty file counts as "no vault yet"
    return { text: await file.text(), version: versionOf(file) };
  }

  async write(text, expected) {
    const file = await this.stat();
    const current = file.size === 0 ? null : versionOf(file);
    if (current !== expected) throw new ConflictError();
    try {
      const writable = await this.handle.createWritable();
      await writable.write(text);
      await writable.close();
    } catch {
      throw new StorageError('denied', 'Lumika kon het bestand niet opslaan. Geef opnieuw toestemming of kies een andere plek.');
    }
    return { version: versionOf(await this.handle.getFile()) };
  }
}
