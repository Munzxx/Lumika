import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { describe, test } from 'node:test';
import { ConflictError, StorageError } from '../../src/js/vault/storage/errors.js';
import { FileHandleStorage } from '../../src/js/vault/storage/file-handle.js';
import { GoogleDriveStorage } from '../../src/js/vault/storage/google-drive.js';
import { MemoryStorage } from '../../src/js/vault/storage/memory.js';
import { VaultStore } from '../../src/js/vault/vault-store.js';
import { VaultError } from '../../src/js/vault/vault.js';

const FAST = 1_000;
const PASSWORD = 'een lange test-zin 2026';
const DATA = { schemaVersion: 5, entries: [{ id: 'a1', amount: 100 }] };
const md5 = (text) => createHash('md5').update(text).digest('hex');

/** A small stand-in for the Drive v3 endpoints that Lumika uses: list, read, create (multipart) and update (media). */
function fakeDrive({ token = 'good-token' } = {}) {
  const files = new Map(); // id -> { name, text, created, space }
  const log = [];
  let counter = 0;
  const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  const meta = (id) => ({ id, md5Checksum: md5(files.get(id).text) });
  const state = { offline: false, failNext: null };

  async function fetchImpl(url, init = {}) {
    if (state.offline) throw new TypeError('network down');
    if (state.failNext) {
      const status = state.failNext;
      state.failNext = null;
      return json({ error: 'x' }, status);
    }
    if (init.headers?.Authorization !== `Bearer ${token}`) return json({ error: 'unauthorized' }, 401);
    const u = new URL(url);
    const method = init.method ?? 'GET';
    log.push(`${method} ${u.pathname}`);
    if (u.pathname === '/drive/v3/files' && method === 'GET') {
      assert.equal(u.searchParams.get('spaces'), 'appDataFolder');
      const name = /name='([^']+)'/.exec(u.searchParams.get('q'))[1];
      const found = [...files.entries()].filter(([, f]) => f.name === name).sort((a, b) => a[1].created - b[1].created);
      return json({ files: found.map(([id]) => meta(id)) });
    }
    const one = /^\/drive\/v3\/files\/([^/]+)$/.exec(u.pathname);
    if (one && method === 'GET') {
      if (!files.has(one[1])) return json({}, 404);
      assert.equal(u.searchParams.get('alt'), 'media');
      return new Response(files.get(one[1]).text, { status: 200 });
    }
    if (u.pathname === '/upload/drive/v3/files' && method === 'POST') {
      const boundary = /boundary=(.+)$/.exec(init.headers['Content-Type'])[1];
      const [, metaPart, contentPart] = init.body.split(`--${boundary}`);
      const metadata = JSON.parse(metaPart.split('\r\n\r\n')[1].replace(/\r\n$/, ''));
      assert.deepEqual(metadata.parents, ['appDataFolder']);
      const text = contentPart.split('\r\n\r\n').slice(1).join('\r\n\r\n').replace(/\r\n$/, '');
      counter += 1;
      const id = `file${counter}`;
      files.set(id, { name: metadata.name, text, created: counter });
      return json(meta(id));
    }
    const upload = /^\/upload\/drive\/v3\/files\/([^/]+)$/.exec(u.pathname);
    if (upload && method === 'PATCH') {
      if (!files.has(upload[1])) return json({}, 404);
      files.get(upload[1]).text = init.body;
      return json(meta(upload[1]));
    }
    return json({}, 400);
  }

  return { fetchImpl, files, log, state };
}

const driveStorage = (drive, token = 'good-token') => new GoogleDriveStorage({ getToken: async () => token, fetchImpl: drive.fetchImpl });

describe('Google Drive storage', () => {
  test('there is nothing to read before the first write, then the file comes back unchanged', async () => {
    const drive = fakeDrive();
    const storage = driveStorage(drive);
    assert.equal(await storage.read(), null);
    const text = '{"hello":"wereld","regel":"a\\nb"}\r\n--x';
    const { version } = await storage.write(text, null);
    assert.deepEqual(await driveStorage(drive).read(), { text, version });
    assert.equal(version, md5(text));
  });

  test('an update needs the version that was read, and returns the new one', async () => {
    const drive = fakeDrive();
    const storage = driveStorage(drive);
    const first = await storage.write('een', null);
    const second = await storage.write('twee', first.version);
    assert.equal(second.version, md5('twee'));
    assert.equal((await storage.read()).text, 'twee');
  });

  test('a write on top of a change from another device is refused and changes nothing', async () => {
    const drive = fakeDrive();
    const mine = driveStorage(drive);
    const other = driveStorage(drive);
    const first = await mine.write('een', null);
    await other.write('van een ander apparaat', (await other.read()).version);
    await assert.rejects(mine.write('mijn wijziging', first.version), ConflictError);
    assert.equal((await mine.read()).text, 'van een ander apparaat');
  });

  test('creating a vault where one already exists is refused', async () => {
    const drive = fakeDrive();
    await driveStorage(drive).write('bestaand', null);
    await assert.rejects(driveStorage(drive).write('nieuw', null), ConflictError);
    assert.equal(drive.files.size, 1);
  });

  test('a file that disappeared is reported, not silently recreated', async () => {
    const drive = fakeDrive();
    const storage = driveStorage(drive);
    const { version } = await storage.write('een', null);
    drive.files.clear();
    await assert.rejects(storage.write('twee', version), (e) => e instanceof StorageError && e.code === 'gone');
    assert.equal(drive.files.size, 0);
  });

  test('errors are told apart: logged out, offline, no permission, other', async () => {
    const drive = fakeDrive();
    await assert.rejects(driveStorage(drive, 'old-token').read(), (e) => e.code === 'auth');
    drive.state.offline = true;
    await assert.rejects(driveStorage(drive).read(), (e) => e.code === 'offline');
    drive.state.offline = false;
    drive.state.failNext = 403;
    await assert.rejects(driveStorage(drive).read(), (e) => e.code === 'denied');
    drive.state.failNext = 500;
    await assert.rejects(driveStorage(drive).read(), (e) => e.code === 'failed');
  });

  test('only the hidden app folder is ever used', async () => {
    const drive = fakeDrive();
    const storage = driveStorage(drive);
    await storage.write('een', null);
    await storage.read();
    assert.ok(drive.log.length > 0);
    // the fake asserts spaces=appDataFolder on every list and parents=[appDataFolder] on every create
  });
});

/** A FileSystemFileHandle stand-in. */
function fakeHandle(initial = '') {
  const state = { text: initial, modified: 1000, permission: 'granted', failWrite: false };
  const handle = {
    state,
    async getFile() {
      if (state.removed) throw Object.assign(new Error('gone'), { name: 'NotFoundError' });
      return { size: new TextEncoder().encode(state.text).length, lastModified: state.modified, text: async () => state.text };
    },
    async createWritable() {
      if (state.failWrite) throw new Error('no');
      let pending = '';
      return {
        write: async (text) => {
          pending += text;
        },
        close: async () => {
          state.text = pending;
          state.modified += 7;
        },
      };
    },
    queryPermission: async () => state.permission,
    requestPermission: async () => {
      state.permission = state.asks ?? 'granted';
      return state.permission;
    },
  };
  return handle;
}

describe('file in a chosen folder', () => {
  test('an empty file means no vault yet; write and read work and versions follow the file', async () => {
    const handle = fakeHandle('');
    const storage = new FileHandleStorage(handle);
    assert.equal(await storage.read(), null);
    const first = await storage.write('een', null);
    assert.deepEqual(await storage.read(), { text: 'een', version: first.version });
    const second = await storage.write('twee', first.version);
    assert.notEqual(second.version, first.version);
  });

  test('a change from outside is noticed before writing', async () => {
    const handle = fakeHandle('');
    const storage = new FileHandleStorage(handle);
    const { version } = await storage.write('een', null);
    handle.state.text = 'andere inhoud';
    handle.state.modified += 1;
    await assert.rejects(storage.write('twee', version), ConflictError);
    assert.equal(handle.state.text, 'andere inhoud');
  });

  test('a removed file and a refused write give clear codes', async () => {
    const handle = fakeHandle('x');
    const storage = new FileHandleStorage(handle);
    const { version } = await storage.read();
    handle.state.failWrite = true;
    await assert.rejects(storage.write('y', version), (e) => e.code === 'denied');
    handle.state.removed = true;
    await assert.rejects(storage.read(), (e) => e.code === 'gone');
  });

  test('permission is asked again only when it is no longer granted', async () => {
    const handle = fakeHandle('x');
    const storage = new FileHandleStorage(handle);
    assert.equal(await storage.ensurePermission(), true);
    handle.state.permission = 'prompt';
    handle.state.asks = 'denied';
    assert.equal(await storage.ensurePermission(), false);
  });
});

describe('vault store', () => {
  test('create, lock, open again with the password and with the recovery key', async () => {
    const storage = new MemoryStorage();
    const store = new VaultStore(storage);
    assert.equal(await store.exists(), false);
    const { recoveryKey } = await store.create({ password: PASSWORD, data: DATA, iterations: FAST });
    assert.equal(await store.exists(), true);
    store.lock();
    assert.equal(store.unlocked, false);
    assert.deepEqual((await new VaultStore(storage).open({ password: PASSWORD })).data, DATA);
    assert.deepEqual((await new VaultStore(storage).open({ recovery: recoveryKey })).data, DATA);
  });

  test('the file in storage is the encrypted file, nothing readable', async () => {
    const storage = new MemoryStorage();
    await new VaultStore(storage).create({ password: PASSWORD, data: { geheim: 'Testbedrijf' }, iterations: FAST });
    assert.ok(!storage.text.includes('Testbedrijf'));
    assert.ok(!storage.text.includes(PASSWORD));
  });

  test('saving works repeatedly; a second device sees the latest data', async () => {
    const storage = new MemoryStorage();
    const pc = new VaultStore(storage);
    await pc.create({ password: PASSWORD, data: DATA, iterations: FAST });
    await pc.save({ ...DATA, setup: true });
    await pc.save({ ...DATA, setup: true, extra: 1 });
    const phone = new VaultStore(storage);
    const { data } = await phone.open({ password: PASSWORD });
    assert.deepEqual(data, { ...DATA, setup: true, extra: 1 });
    assert.equal(phone.session.rev, 3);
  });

  test('two devices saving after each other without reloading: the second is refused and loses nothing', async () => {
    const storage = new MemoryStorage();
    const pc = new VaultStore(storage);
    await pc.create({ password: PASSWORD, data: DATA, iterations: FAST });
    const phone = new VaultStore(storage);
    await phone.open({ password: PASSWORD });
    await pc.save({ ...DATA, from: 'pc' });
    const before = storage.text;
    await assert.rejects(phone.save({ ...DATA, from: 'phone' }), ConflictError);
    assert.equal(storage.text, before);
    // after reloading, the phone can save
    await phone.open({ password: PASSWORD });
    await phone.save({ ...DATA, from: 'phone' });
    assert.equal((await new VaultStore(storage).open({ password: PASSWORD })).data.from, 'phone');
  });

  test('a refused save leaves the revision of this device where it was', async () => {
    const storage = new MemoryStorage();
    const pc = new VaultStore(storage);
    await pc.create({ password: PASSWORD, data: DATA, iterations: FAST });
    storage.external(storage.text);
    const rev = pc.session.rev;
    await assert.rejects(pc.save(DATA), ConflictError);
    assert.equal(pc.session.rev, rev);
  });

  test('creating where a vault already exists is refused', async () => {
    const storage = new MemoryStorage();
    await new VaultStore(storage).create({ password: PASSWORD, data: DATA, iterations: FAST });
    await assert.rejects(new VaultStore(storage).create({ password: 'een andere lange zin 12', data: {}, iterations: FAST }), ConflictError);
    assert.deepEqual((await new VaultStore(storage).open({ password: PASSWORD })).data, DATA);
  });

  test('an older copy put back in place is flagged', async () => {
    const storage = new MemoryStorage();
    const pc = new VaultStore(storage);
    await pc.create({ password: PASSWORD, data: DATA, iterations: FAST });
    const old = storage.text;
    await pc.save({ ...DATA, newer: true });
    const lastSeenRev = pc.lastSeenRev;
    storage.external(old);
    const again = new VaultStore(storage, { lastSeenRev });
    const { rolledBack } = await again.open({ password: PASSWORD });
    assert.equal(rolledBack, true);
    assert.equal((await new VaultStore(storage).open({ password: PASSWORD })).rolledBack, false);
  });

  test('saving while locked, opening an empty place and opening with a wrong password fail cleanly', async () => {
    const storage = new MemoryStorage();
    const store = new VaultStore(storage);
    await assert.rejects(store.save(DATA), (e) => e instanceof VaultError && e.code === 'locked');
    await assert.rejects(store.open({ password: PASSWORD }), (e) => e.code === 'bad-format');
    await store.create({ password: PASSWORD, data: DATA, iterations: FAST });
    store.lock();
    await assert.rejects(store.open({ password: 'verkeerde lange zin 0' }), (e) => e.code === 'wrong-key');
    assert.equal(store.unlocked, false);
  });

  test('works the same on top of the Drive and file storages', async () => {
    for (const make of [() => driveStorage(fakeDrive()), () => new FileHandleStorage(fakeHandle(''))]) {
      const storage = make();
      const store = new VaultStore(storage);
      await store.create({ password: PASSWORD, data: DATA, iterations: FAST });
      await store.save({ ...DATA, n: 2 });
      assert.deepEqual((await new VaultStore(storage).open({ password: PASSWORD })).data, { ...DATA, n: 2 });
    }
  });
});
