import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { fromBase64Url, fromRecoveryText, toBase64Url, toRecoveryText } from '../../src/js/vault/encoding.js';
import { changePassword, createVault, readVaultFile, renewRecoveryKey, saveVault, unlockVault, VaultError } from '../../src/js/vault/vault.js';

// Low iteration count keeps the tests fast; the format accepts it, the app always uses the default.
const FAST = 1_000;
const PASSWORD = 'een lange test-zin 2026';
const DATA = { schemaVersion: 5, company: { name: 'Testbedrijf' }, entries: [{ id: 'a1', amount: 12345 }] };

const create = (data = DATA, password = PASSWORD) => createVault({ password, data, iterations: FAST });
const rejects = (promise, code) => assert.rejects(promise, (error) => error instanceof VaultError && error.code === code);

describe('encoding', () => {
  test('base64url round trips every byte value and large inputs', () => {
    const all = Uint8Array.from({ length: 256 }, (_, i) => i);
    assert.deepEqual(fromBase64Url(toBase64Url(all)), all);
    const big = new Uint8Array(200_000).map((_, i) => i % 251);
    assert.deepEqual(fromBase64Url(toBase64Url(big)), big);
    assert.doesNotMatch(toBase64Url(all), /[+/=]/);
    assert.throws(() => fromBase64Url('abc+/='));
  });

  test('recovery text has 52 characters in groups of four and round trips', () => {
    const bytes = Uint8Array.from({ length: 32 }, (_, i) => (i * 37 + 11) % 256);
    const text = toRecoveryText(bytes);
    assert.match(text, /^([0-9A-HJKMNP-TV-Z]{4}-){12}[0-9A-HJKMNP-TV-Z]{4}$/);
    assert.deepEqual(fromRecoveryText(text), bytes);
  });

  test('recovery text is read forgivingly but not carelessly', () => {
    const bytes = Uint8Array.from({ length: 32 }, (_, i) => 255 - i * 3);
    const text = toRecoveryText(bytes);
    assert.deepEqual(fromRecoveryText(text.toLowerCase().replaceAll('-', ' ')), bytes);
    assert.throws(() => fromRecoveryText(text.slice(0, -1)), /wrong length/);
    assert.throws(() => fromRecoveryText(`${text.slice(0, -1)}U`), /bad character/);
  });
});

describe('creating and opening a vault', () => {
  test('the data comes back exactly, with the password', async () => {
    const { file } = await create();
    const { data, session } = await unlockVault(JSON.stringify(file), { password: PASSWORD });
    assert.deepEqual(data, DATA);
    assert.equal(session.rev, 1);
  });

  test('the file contains nothing readable from the data or the password', async () => {
    const { file, recoveryKey } = await create();
    const text = JSON.stringify(file);
    for (const secret of ['Testbedrijf', 'amount', '12345', PASSWORD, recoveryKey, recoveryKey.replaceAll('-', '')]) assert.ok(!text.includes(secret), secret);
  });

  test('a wrong password is refused with a clear code', async () => {
    const { file } = await create();
    await rejects(unlockVault(file, { password: 'een andere lange zin 1' }), 'wrong-key');
    await rejects(unlockVault(file, { password: '' }), 'wrong-key');
  });

  test('the recovery key opens the vault; a wrong or malformed one is refused', async () => {
    const { file, recoveryKey } = await create();
    const { data } = await unlockVault(file, { recovery: recoveryKey.toLowerCase() });
    assert.deepEqual(data, DATA);
    const other = (await create()).recoveryKey;
    await rejects(unlockVault(file, { recovery: other }), 'wrong-key');
    await rejects(unlockVault(file, { recovery: 'ABCD-EFGH' }), 'bad-recovery-key');
  });

  test('a short password is refused when the vault is created', async () => {
    await rejects(createVault({ password: 'kort', data: DATA, iterations: FAST }), 'weak-password');
  });

  test('the same password typed in a different Unicode form still opens it', async () => {
    const composed = 'café geheim wachtwoord'; // é as one character
    const decomposed = 'café geheim wachtwoord'; // e followed by a combining accent
    const { file } = await create(DATA, composed);
    const { data } = await unlockVault(file, { password: decomposed });
    assert.deepEqual(data, DATA);
  });

  test('two vaults with the same password and data share nothing', async () => {
    const one = await create();
    const two = await create();
    assert.notEqual(one.file.vaultId, two.file.vaultId);
    assert.notEqual(one.file.kdf.salt, two.file.kdf.salt);
    assert.notEqual(one.file.payload.ct, two.file.payload.ct);
    assert.notEqual(one.recoveryKey, two.recoveryKey);
  });
});

describe('saving', () => {
  test('every save gets the next revision, a new nonce and new ciphertext, and opens again', async () => {
    const first = await create();
    const changed = { ...DATA, entries: [...DATA.entries, { id: 'a2', amount: 1 }] };
    const second = await saveVault(first.session, changed);
    const third = await saveVault(second.session, changed);
    assert.deepEqual([first.file.rev, second.file.rev, third.file.rev], [1, 2, 3]);
    assert.notEqual(second.file.payload.iv, third.file.payload.iv);
    assert.notEqual(second.file.payload.ct, third.file.payload.ct);
    const opened = await unlockVault(third.file, { password: PASSWORD });
    assert.deepEqual(opened.data, changed);
    assert.equal(opened.session.rev, 3);
  });

  test('a save leaves the vault id and key settings alone', async () => {
    const first = await create();
    const second = await saveVault(first.session, DATA);
    assert.equal(second.file.vaultId, first.file.vaultId);
    assert.deepEqual(second.file.kdf, first.file.kdf);
    assert.deepEqual(second.file.slots, first.file.slots);
  });
});

describe('tampering', () => {
  const flip = (text) => `${text.slice(0, 4)}${text[4] === 'A' ? 'B' : 'A'}${text.slice(5)}`;

  test('changing the ciphertext, a nonce or a wrapped key is noticed', async () => {
    const { file } = await create();
    const variants = [
      { ...file, payload: { ...file.payload, ct: flip(file.payload.ct) } },
      { ...file, payload: { ...file.payload, iv: flip(file.payload.iv) } },
      { ...file, slots: file.slots.map((s) => (s.type === 'password' ? { ...s, ct: flip(s.ct) } : s)) },
    ];
    for (const variant of variants) await rejects(unlockVault(variant, { password: PASSWORD }), 'wrong-key');
  });

  test('changing the revision or the vault id in the clear is noticed', async () => {
    const { file } = await create();
    await rejects(unlockVault({ ...file, rev: file.rev + 1 }, { password: PASSWORD }), 'wrong-key');
    await rejects(unlockVault({ ...file, vaultId: toBase64Url(new Uint8Array(16)) }, { password: PASSWORD }), 'wrong-key');
  });

  test('moving the recovery slot into the password slot does not work', async () => {
    const { file } = await create();
    const recovery = file.slots.find((s) => s.type === 'recovery');
    const swapped = { ...file, slots: [{ ...recovery, type: 'password' }] };
    await rejects(unlockVault(swapped, { password: PASSWORD }), 'wrong-key');
  });
});

describe('reading a file that is not a vault', () => {
  test('text, other JSON and a newer version are told apart', async () => {
    const { file } = await create();
    assert.throws(() => readVaultFile('geen json'), (e) => e.code === 'bad-format');
    assert.throws(() => readVaultFile({ hello: 'world' }), (e) => e.code === 'bad-format');
    assert.throws(() => readVaultFile({ ...file, v: 2 }), (e) => e.code === 'unsupported');
    assert.throws(() => readVaultFile({ ...file, rev: 0 }), (e) => e.code === 'bad-format');
    assert.throws(() => readVaultFile({ ...file, vaultId: 'x' }), (e) => e.code === 'bad-format');
    assert.throws(() => readVaultFile({ ...file, slots: [{ type: 'other', iv: 'a', ct: 'b' }] }), (e) => e.code === 'bad-format');
  });

  test('key-derivation settings outside the allowed range are refused before any work is done', async () => {
    const { file } = await create();
    for (const iterations of [1, 999, 5_000_001, 1.5, '1000']) {
      assert.throws(() => readVaultFile({ ...file, kdf: { ...file.kdf, iterations } }), (e) => e.code === 'bad-format', String(iterations));
    }
    assert.throws(() => readVaultFile({ ...file, kdf: { ...file.kdf, name: 'md5' } }), (e) => e.code === 'bad-format');
  });
});

describe('changing the password and the recovery key', () => {
  test('the new password works, the old one does not, the recovery key and data are untouched', async () => {
    const first = await create();
    const changed = await changePassword(first.session, DATA, 'een nieuwe lange zin 99', FAST);
    assert.notEqual(changed.file.kdf.salt, first.file.kdf.salt);
    assert.equal(changed.file.rev, 2);
    assert.deepEqual((await unlockVault(changed.file, { password: 'een nieuwe lange zin 99' })).data, DATA);
    await rejects(unlockVault(changed.file, { password: PASSWORD }), 'wrong-key');
    assert.deepEqual((await unlockVault(changed.file, { recovery: first.recoveryKey })).data, DATA);
  });

  test('a weak new password is refused and nothing changes', async () => {
    const first = await create();
    await rejects(changePassword(first.session, DATA, 'kort'), 'weak-password');
  });

  test('a new recovery key replaces the old one; the password keeps working', async () => {
    const first = await create();
    const renewed = await renewRecoveryKey(first.session, DATA);
    assert.notEqual(renewed.recoveryKey, first.recoveryKey);
    assert.deepEqual((await unlockVault(renewed.file, { recovery: renewed.recoveryKey })).data, DATA);
    await rejects(unlockVault(renewed.file, { recovery: first.recoveryKey }), 'wrong-key');
    assert.deepEqual((await unlockVault(renewed.file, { password: PASSWORD })).data, DATA);
  });

  test('a save after a password change keeps the new key settings', async () => {
    const first = await create();
    const changed = await changePassword(first.session, DATA, 'een nieuwe lange zin 99', FAST);
    const saved = await saveVault(changed.session, { ...DATA, setup: true });
    const opened = await unlockVault(saved.file, { password: 'een nieuwe lange zin 99' });
    assert.equal(opened.data.setup, true);
    assert.equal(opened.session.rev, 3);
  });
});

describe('size', () => {
  test('a vault with a lot of data opens again and stays reasonably small', async () => {
    const entries = Array.from({ length: 5000 }, (_, i) => ({ id: `e${i}`, amount: i * 7, note: 'verkoop' }));
    const { file } = await create({ ...DATA, entries });
    const text = JSON.stringify(file);
    const opened = await unlockVault(text, { password: PASSWORD });
    assert.equal(opened.data.entries.length, 5000);
    assert.ok(text.length < JSON.stringify(entries).length * 1.5);
  });
});
