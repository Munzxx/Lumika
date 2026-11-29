// The vault file in the user's own Google Drive, through Google's REST API.
//
// The file lives in the hidden "app data" folder of this app (scope drive.appdata): Lumika cannot see any
// other file in the Drive, and the user does not see this one in the normal Drive list. The file is
// already encrypted before it gets here; Google only ever holds ciphertext.
//
// Drive has no "write only if unchanged". The version is the file's md5Checksum, checked just before
// writing. A very small window remains between that check and the write; Drive keeps earlier revisions.
//
// `getToken()` must return a valid access token (and may ask the person to log in again). `fetchImpl` is
// injectable so tests can run without a network.

import { ConflictError, StorageError } from './errors.js';

const API = 'https://www.googleapis.com/drive/v3';
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3';
const SPACE = 'appDataFolder';

export class GoogleDriveStorage {
  constructor({ getToken, fetchImpl = (...args) => globalThis.fetch(...args), fileName = 'lumika.vault' }) {
    this.getToken = getToken;
    this.fetch = fetchImpl;
    this.fileName = fileName;
    this.fileId = null;
  }

  async request(url, init = {}) {
    const token = await this.getToken();
    let response;
    try {
      response = await this.fetch(url, { ...init, headers: { ...init.headers, Authorization: `Bearer ${token}` } });
    } catch {
      throw new StorageError('offline', 'Geen verbinding met Google Drive.');
    }
    if (response.ok) return response;
    if (response.status === 401) throw new StorageError('auth', 'Je bent uitgelogd bij Google. Log opnieuw in.');
    if (response.status === 403) throw new StorageError('denied', 'Google geeft Lumika geen toegang. Controleer de toestemming of probeer het later opnieuw.');
    if (response.status === 404) throw new StorageError('gone', 'Het bestand staat niet meer in Google Drive.');
    throw new StorageError('failed', `Google Drive gaf een fout (${response.status}).`);
  }

  /** The oldest file with the vault name, so a duplicate created by a race never replaces the first one. */
  async find() {
    const q = encodeURIComponent(`name='${this.fileName}' and trashed=false`);
    const url = `${API}/files?spaces=${SPACE}&q=${q}&orderBy=createdTime&pageSize=10&fields=files(id,md5Checksum)`;
    const { files } = await (await this.request(url)).json();
    const file = files?.[0] ?? null;
    this.fileId = file ? file.id : null;
    return file;
  }

  async read() {
    const file = await this.find(); // metadata first: if the file changes meanwhile the version is older than the text, which is safe
    if (!file) return null;
    const text = await (await this.request(`${API}/files/${file.id}?alt=media`)).text();
    return { text, version: file.md5Checksum };
  }

  async write(text, expected) {
    const current = await this.find();
    if (!current) {
      if (expected !== null) throw new StorageError('gone', 'Het kluisbestand is uit Google Drive verdwenen.');
      return this.create(text);
    }
    if (expected === null || current.md5Checksum !== expected) throw new ConflictError();
    const url = `${UPLOAD}/files/${current.id}?uploadType=media&fields=md5Checksum`;
    const response = await this.request(url, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: text });
    return { version: (await response.json()).md5Checksum };
  }

  async create(text) {
    const boundary = `lumika-${Math.random().toString(36).slice(2)}`;
    const metadata = JSON.stringify({ name: this.fileName, parents: [SPACE], mimeType: 'application/json' });
    const body = `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${metadata}\r\n--${boundary}\r\nContent-Type: application/json\r\n\r\n${text}\r\n--${boundary}--`;
    const response = await this.request(`${UPLOAD}/files?uploadType=multipart&fields=id,md5Checksum`, {
      method: 'POST',
      headers: { 'Content-Type': `multipart/related; boundary=${boundary}` },
      body,
    });
    const file = await response.json();
    this.fileId = file.id;
    return { version: file.md5Checksum };
  }
}
