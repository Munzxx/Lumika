import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import '../../src/js/modules/index.js';
import { createStore } from '../../src/js/store/store.js';
import { ConflictError, StorageError } from '../../src/js/vault/storage/errors.js';
import { MemoryStorage } from '../../src/js/vault/storage/memory.js';
import { createSaver } from '../../src/js/vault/saver.js';
import { VaultStore } from '../../src/js/vault/vault-store.js';
import { defaultData } from '../../src/js/store/schema.js';

const PASSWORD = 'een lange test-zin 2026';

/** Timers that only run when the test says so. */
function manualTimers() {
  const pending = new Map();
  let next = 1;
  return {
    set: (fn, ms) => {
      pending.set(next, { fn, ms });
      return next++;
    },
    clear: (id) => pending.delete(id),
    pending,
    async fire() {
      const [id, item] = [...pending.entries()][0];
      pending.delete(id);
      item.fn();
      await new Promise((resolve) => setImmediate(resolve));
    },
  };
}

async function setup() {
  const storage = new MemoryStorage();
  const vault = new VaultStore(storage);
  await vault.create({ password: PASSWORD, data: { n: 0 }, iterations: 1000 });
  const timers = manualTimers();
  const saver = createSaver(vault, { delayMs: 1500, timers });
  const phases = [];
  saver.onChange((s) => phases.push(s.phase));
  return { storage, vault, timers, saver, phases };
}

describe('background saver', () => {
  test('changes wait for the delay, then one save carries all of them', async () => {
    const { storage, vault, timers, saver } = await setup();
    const before = storage.counter;
    saver.queue({ n: 1 });
    saver.queue({ n: 2 });
    saver.queue({ n: 3 });
    assert.equal(storage.counter, before);
    assert.equal(timers.pending.size, 1);
    assert.equal([...timers.pending.values()][0].ms, 1500);
    await timers.fire();
    await saver.flush();
    assert.equal(storage.counter, before + 1);
    assert.equal(saver.state.phase, 'idle');
    assert.deepEqual((await new VaultStore(storage).open({ password: PASSWORD })).data, { n: 3 });
    assert.equal(vault.session.rev, 2);
  });

  test('flush saves immediately and the phases go dirty, saving, idle', async () => {
    const { saver, phases } = await setup();
    saver.queue({ n: 1 });
    await saver.flush();
    assert.deepEqual(phases, ['dirty', 'saving', 'idle']);
    assert.ok(saver.state.lastSavedAt > 0);
  });

  test('a change made while saving is saved right after', async () => {
    const { storage, vault, saver } = await setup();
    const original = vault.save.bind(vault);
    let first = true;
    vault.save = async (data) => {
      if (first) {
        first = false;
        saver.queue({ n: 2 }); // arrives while the first save is running
      }
      return original(data);
    };
    saver.queue({ n: 1 });
    await saver.flush();
    assert.deepEqual((await new VaultStore(storage).open({ password: PASSWORD })).data, { n: 2 });
    assert.equal(saver.pending, false);
  });

  test('a conflict stops saving, keeps the data in memory and writes nothing', async () => {
    const { storage, saver } = await setup();
    storage.external(storage.text);
    const before = storage.text;
    saver.queue({ n: 1 });
    await saver.flush();
    assert.equal(saver.state.phase, 'conflict');
    assert.equal(storage.text, before);
    assert.deepEqual(saver.unsaved(), { n: 1 });
    saver.queue({ n: 2 }); // later changes are kept but nothing is tried
    await saver.flush();
    assert.equal(storage.text, before);
    assert.deepEqual(saver.unsaved(), { n: 2 });
  });

  test('after a conflict the person can load the other version and carry on', async () => {
    const { storage, vault, saver } = await setup();
    const other = new VaultStore(storage);
    await other.open({ password: PASSWORD });
    await other.save({ n: 'van de telefoon' });
    saver.queue({ n: 1 });
    await saver.flush();
    assert.equal(saver.state.phase, 'conflict');
    const { data } = await vault.reload();
    assert.deepEqual(data, { n: 'van de telefoon' });
    saver.discard();
    assert.equal(saver.state.phase, 'idle');
    saver.queue({ n: 'verder' });
    await saver.flush();
    assert.deepEqual((await new VaultStore(storage).open({ password: PASSWORD })).data, { n: 'verder' });
  });

  test('a login that ran out waits for a new login, then saves what was kept', async () => {
    const { storage, vault, saver } = await setup();
    const original = vault.save.bind(vault);
    vault.save = async () => {
      throw new StorageError('auth', 'Je bent uitgelogd bij Google.');
    };
    saver.queue({ n: 1 });
    await saver.flush();
    assert.equal(saver.state.phase, 'auth');
    saver.queue({ n: 2 });
    assert.equal(saver.state.phase, 'auth');
    vault.save = original;
    await saver.resume();
    assert.equal(saver.state.phase, 'idle');
    assert.deepEqual((await new VaultStore(storage).open({ password: PASSWORD })).data, { n: 2 });
  });

  test('without a connection it tries again later, and the data is kept', async () => {
    const { storage, vault, timers, saver } = await setup();
    const original = vault.save.bind(vault);
    vault.save = async () => {
      throw new StorageError('offline', 'Geen verbinding.');
    };
    saver.queue({ n: 1 });
    await saver.flush();
    assert.equal(saver.state.phase, 'offline');
    assert.equal(timers.pending.size, 1);
    assert.equal([...timers.pending.values()][0].ms, 10_000);
    vault.save = original;
    await timers.fire();
    await saver.flush(); // waits for the save that the timer started; the real encryption takes longer on a slow machine
    assert.equal(saver.state.phase, 'idle');
    assert.deepEqual((await new VaultStore(storage).open({ password: PASSWORD })).data, { n: 1 });
  });

  test('a refused write is reported and not retried by itself', async () => {
    const { vault, timers, saver } = await setup();
    vault.save = async () => {
      throw new StorageError('denied', 'Geen toestemming.');
    };
    saver.queue({ n: 1 });
    await saver.flush();
    assert.equal(saver.state.phase, 'error');
    assert.equal(timers.pending.size, 0);
    assert.equal(saver.pending, true);
  });
});

describe('store with a vault', () => {
  test('saving hands the data to the saver, stamps changes and writes nothing to the browser', async () => {
    const written = [];
    const browser = { getItem: () => null, setItem: (...args) => written.push(args), removeItem: () => {} };
    const store = createStore(browser, { now: () => 5000 });
    const queued = [];
    store.configure({ storage: null, sink: { queue: (data) => queued.push(data) } });
    assert.equal(store.mode, 'vault');
    assert.equal(store.persistent, true);
    const data = defaultData();
    store.setData(data);
    data.contacts.push({ id: 'c1', name: 'Klant', type: 'klant', kvk: '', btw: '', email: '', note: '' });
    assert.equal(store.save(), true);
    assert.equal(queued.length, 1);
    assert.equal(queued[0], store.data);
    assert.equal(store.data.contacts[0].updatedAt, 5000);
    assert.deepEqual(written, []);
  });

  test('records removed from the data end up in the deleted list when it is saved', () => {
    const store = createStore(null, { now: () => 7000 });
    store.configure({ sink: { queue: () => {} } });
    const data = defaultData();
    data.contacts.push({ id: 'c1', name: 'Klant', type: 'klant', kvk: '', btw: '', email: '', note: '' });
    store.setData(data);
    data.contacts.splice(0, 1);
    store.save();
    assert.deepEqual(store.data.deleted, [{ id: 'c1', at: 7000 }]);
  });

  test('without storage or a vault (example data) saving keeps nothing and says so', () => {
    const store = createStore(null);
    assert.equal(store.mode, 'memory');
    assert.equal(store.save(), false);
  });

  test('the browser way still works the same: data is written to localStorage with change times', () => {
    const map = new Map();
    const storage = { getItem: (k) => map.get(k) ?? null, setItem: (k, v) => map.set(k, v), removeItem: (k) => map.delete(k) };
    const store = createStore(storage, { now: () => 9000 });
    store.load();
    store.data.contacts.push({ id: 'c1', name: 'Klant', type: 'klant', kvk: '', btw: '', email: '', note: '' });
    assert.equal(store.save(), true);
    assert.equal(JSON.parse(map.get('lumika.data')).contacts[0].updatedAt, 9000);
    const again = createStore(storage);
    again.load();
    assert.equal(again.data.contacts[0].updatedAt, 9000);
  });
});

describe('vault store: password, recovery key and reload', () => {
  test('changing the password through the store saves the data and the new password works', async () => {
    const storage = new MemoryStorage();
    const vault = new VaultStore(storage);
    const { recoveryKey } = await vault.create({ password: PASSWORD, data: { n: 1 }, iterations: 1000 });
    await vault.changePassword('een nieuwe lange zin 99', { n: 2 }, 1000);
    assert.deepEqual((await new VaultStore(storage).open({ password: 'een nieuwe lange zin 99' })).data, { n: 2 });
    await assert.rejects(new VaultStore(storage).open({ password: PASSWORD }), (e) => e.code === 'wrong-key');
    assert.deepEqual((await new VaultStore(storage).open({ recovery: recoveryKey })).data, { n: 2 });
  });

  test('a new recovery key replaces the old one', async () => {
    const storage = new MemoryStorage();
    const vault = new VaultStore(storage);
    const { recoveryKey } = await vault.create({ password: PASSWORD, data: { n: 1 }, iterations: 1000 });
    const renewed = await vault.renewRecoveryKey({ n: 1 });
    assert.notEqual(renewed, recoveryKey);
    await assert.rejects(new VaultStore(storage).open({ recovery: recoveryKey }), (e) => e.code === 'wrong-key');
    assert.deepEqual((await new VaultStore(storage).open({ recovery: renewed })).data, { n: 1 });
  });

  test('a password changed on another device does not lock this one out of reloading', async () => {
    const storage = new MemoryStorage();
    const pc = new VaultStore(storage);
    await pc.create({ password: PASSWORD, data: { n: 1 }, iterations: 1000 });
    const phone = new VaultStore(storage);
    await phone.open({ password: PASSWORD });
    await pc.changePassword('een nieuwe lange zin 99', { n: 2 }, 1000);
    assert.deepEqual((await phone.reload()).data, { n: 2 });
    await phone.save({ n: 3 });
    assert.deepEqual((await new VaultStore(storage).open({ password: 'een nieuwe lange zin 99' })).data, { n: 3 });
  });

  test('reloading refuses a different vault in the same place', async () => {
    const storage = new MemoryStorage();
    const vault = new VaultStore(storage);
    await vault.create({ password: PASSWORD, data: { n: 1 }, iterations: 1000 });
    const other = new MemoryStorage();
    await new VaultStore(other).create({ password: PASSWORD, data: { n: 9 }, iterations: 1000 });
    storage.external(other.text);
    await assert.rejects(vault.reload(), (e) => e.code === 'other-vault');
  });

  test('saving after a conflict error leaves the revision where it was', async () => {
    const storage = new MemoryStorage();
    const vault = new VaultStore(storage);
    await vault.create({ password: PASSWORD, data: { n: 1 }, iterations: 1000 });
    storage.external(storage.text);
    await assert.rejects(vault.changePassword('een nieuwe lange zin 99', { n: 1 }, 1000), ConflictError);
    assert.equal(vault.session.rev, 1);
  });
});
