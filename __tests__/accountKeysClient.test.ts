import Toast from 'react-native-toast-message';
import { sha256 } from '@noble/hashes/sha2';
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils';
import { AccountKeyLockedError, rollbackAccountKeyMigration, StorageApiError, StorageRegressedError } from '@/lib/chat/accountKeys';
import {
  AccountIdentityChangedError,
  accountKeyTransport,
  forgetDeletedAccount,
  getChatKeyring,
  invalidateChatKeyring,
  loadAccountKeysState,
  RollbackPendingError,
  runOwnRollback,
  signOutWarning,
  walletWrapKeyFor,
} from '@/lib/chat/accountKeysClient';
import { bindWalletPin, deviceKeyStore } from '@/lib/chat/deviceKeyStore';
import { rollbackTokens } from '@/lib/chat/rollbackTokens';
import { encryptChatDocument, forgetAccountKey, rememberAccountKey } from '@/lib/chat/encryptedV2';

// Shared by every module registry, so a fresh registry stands in for an app restart.
const mockSecureItems = new Map<string, string>();
jest.mock('expo-secure-store', () => ({
  AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY: 1,
  getItemAsync: jest.fn(async (key: string) => mockSecureItems.get(key) ?? null),
  setItemAsync: jest.fn(async (key: string, value: string) => {
    mockSecureItems.set(key, value);
  }),
  deleteItemAsync: jest.fn(async (key: string) => {
    mockSecureItems.delete(key);
  }),
}));

jest.mock('react-native-toast-message', () => ({ __esModule: true, default: { show: jest.fn() } }));

jest.mock('@/constants/api', () => ({
  buildTeeEnclaveUrl: jest.fn((path: string) => `https://tee.example${path}`),
}));

jest.mock('@/utils/api', () => {
  let nonce = 0;
  return {
    buildAuthMessage: jest.fn((action: string) => `Pryv TEE | action=${action} | nonce=n-${++nonce} | ts=2026-12-21T00:00:00.000Z`),
    buildWalletAuthHeaders: jest.fn((walletAddress: string, authMessage: string, signature: string) => ({
      'x-wallet-address': walletAddress,
      'x-pryv-tee-auth-message': authMessage,
      'x-pryv-tee-auth-signature': signature,
    })),
  };
});

const KEY_ID = 'a'.repeat(32);
const manifest = (storageEpoch: string, extra: Record<string, unknown> = {}) => ({
  version: 1, revision: 2, storageEpoch, keyEpoch: 1, accountKeyId: KEY_ID, wraps: [], ...extra,
});
const reply = (status: number, body: unknown) => ({ status, text: async () => JSON.stringify(body) });

type Sent = { url: string; method: string; headers: Record<string, string>; body?: string };

function identityFor(userHash: string, answers: ReturnType<typeof reply>[]) {
  const sent: Sent[] = [];
  const fetchImpl = jest.fn(async (url: string, init: { method: string; headers: Record<string, string>; body?: string }) => {
    sent.push({ url, ...init });
    const next = answers.shift();
    if (!next) throw new Error(`unexpected request ${init.method} ${url}`);
    return next;
  });
  const identity = {
    // One wallet per account: a wallet is bound to the first account seen for it.
    walletAddress: `0x${userHash.slice(0, 40)}`,
    userHash,
    signMessage: jest.fn(async () => `0x${'11'.repeat(65)}`),
    fetchImpl: fetchImpl as unknown as typeof fetch,
  };
  return { identity, sent };
}

describe('keys on this phone', () => {
  const account = { key: new Uint8Array(32).fill(5), keyEpoch: 1, accountKeyId: KEY_ID };

  it('says before a sign-out which key would be lost, and nothing when none is needed here', async () => {
    const userHash = '71'.repeat(32);
    const { identity } = identityFor(userHash, [reply(404, { error: 'Not found' })]);
    expect(await signOutWarning(userHash, true)).toBeNull();
    await walletWrapKeyFor(identity)();
    // Chats under the device key: no recovery key exists.
    expect(await signOutWarning(userHash, true)).toMatch(/open only on this phone/);
    expect(await signOutWarning(userHash, false)).toBeNull();
    // An account key: signing out deletes it.
    await deviceKeyStore.save(userHash, account);
    await deviceKeyStore.savePin(userHash, { accountKeyId: KEY_ID, storageEpoch: 'committed' });
    expect(await signOutWarning(userHash, true)).toMatch(/signing out deletes it/);
    // Locked: the account key is not on this phone, and the device key no longer opens the chats.
    await deviceKeyStore.clear(userHash);
    expect(await signOutWarning(userHash, true)).toBeNull();
  });

  it('warns when the key store cannot be read', async () => {
    const SecureStore = jest.requireMock('expo-secure-store') as { getItemAsync: jest.Mock };
    SecureStore.getItemAsync.mockRejectedValueOnce(new Error('locked'));
    expect(await signOutWarning('72'.repeat(32), true)).toMatch(/signing out deletes it/);
  });

  it('forgets a deleted account, so the same sign-in can start a new one', async () => {
    const userHash = '73'.repeat(32);
    const { identity } = identityFor(userHash, [
      reply(404, { error: 'Not found' }),
      reply(200, { storageEpoch: 'committed', manifest: manifest('committed') }),
      reply(200, { storageEpoch: 'legacy', manifest: null }),
    ]);
    const oldDeviceKey = await walletWrapKeyFor(identity)();
    await deviceKeyStore.save(userHash, account);
    await loadAccountKeysState(identity, true);
    await forgetDeletedAccount(userHash);
    expect(await deviceKeyStore.load(userHash)).toBeNull();
    // Without this, storage without a manifest reads as an older state and nothing is ever saved.
    await expect(loadAccountKeysState(identity, true)).resolves.toMatchObject({ storageEpoch: 'legacy' });
    identity.fetchImpl = (async () => reply(404, { error: 'Not found' })) as unknown as typeof fetch;
    expect(await walletWrapKeyFor(identity)()).not.toEqual(oldDeviceKey);
  });
});

describe('account-key client', () => {
  it('binds account-key and storage-epoch requests to the exact body bytes it sends', async () => {
    const { identity, sent } = identityFor('b'.repeat(64), [
      reply(200, { storageEpoch: 'migrating', manifest: manifest('migrating') }),
      reply(200, { storageEpoch: 'committed', manifest: manifest('committed') }),
      reply(200, { revision: 1 }),
    ]);
    const transport = accountKeyTransport(identity);
    await transport.putManifest(0, { version: 1, keyEpoch: 1, accountKeyId: KEY_ID, wraps: [] });
    await transport.transition('commit', 2, { historyRevision: 1, chats: [] });
    const chat = encryptChatDocument({ chatId: 'chat-1', revision: 1, createdAt: 1, updatedAt: 1, messages: [], userWrapKey: new Uint8Array(32).fill(7) });
    await transport.putChat('chat-1', chat, 0);

    const [manifestWrite, commit, chatWrite] = sent;
    for (const [request, action] of [[manifestWrite, 'account_keys_write'], [commit, 'storage_epoch_commit']] as const) {
      const message = request.headers['x-pryv-tee-auth-message'];
      expect(message).toMatch(new RegExp(`^Pryv TEE \\| action=${action} \\| nonce=[^|]+ \\| ts=[^|]+ \\| body=[0-9a-f]{64}$`));
      expect(message.endsWith(` | body=${bytesToHex(sha256(utf8ToBytes(request.body!)))}`)).toBe(true);
      expect(identity.signMessage).toHaveBeenCalledWith(message);
    }
    expect(JSON.parse(commit.body!)).toEqual({ userId: 'b'.repeat(64), transition: 'commit', expectedRevision: 2, inventory: { historyRevision: 1, chats: [] } });
    // Chat writes are body-bound too, with no auth inside the body.
    expect(chatWrite.headers['x-pryv-tee-auth-message']).toBe(
      chatWrite.headers['x-pryv-tee-auth-message'].replace(/ \| body=.*$/, '') + ` | body=${bytesToHex(sha256(utf8ToBytes(chatWrite.body!)))}`
    );
    expect(chatWrite.headers['x-pryv-tee-auth-message']).toMatch(/^Pryv TEE \| action=chat_write \| nonce=[^|]+ \| ts=[^|]+ \| body=[0-9a-f]{64}$/);
    expect(Object.keys(JSON.parse(chatWrite.body!)).sort()).toEqual(['chatId', 'document', 'expectedRevision', 'userId']);
  });

  it('caches the storage state for 30 seconds, except while migrating', async () => {
    const { identity, sent } = identityFor('c'.repeat(64), [
      reply(200, { storageEpoch: 'legacy', manifest: null }),
      reply(200, { storageEpoch: 'migrating', manifest: manifest('migrating') }),
      reply(200, { storageEpoch: 'migrating', manifest: manifest('migrating') }),
    ]);
    expect((await loadAccountKeysState(identity)).storageEpoch).toBe('legacy');
    expect((await loadAccountKeysState(identity)).storageEpoch).toBe('legacy');
    expect(sent).toHaveLength(1);
    invalidateChatKeyring(identity.userHash);
    expect((await loadAccountKeysState(identity)).storageEpoch).toBe('migrating');
    expect((await loadAccountKeysState(identity)).storageEpoch).toBe('migrating');
    expect(sent).toHaveLength(3);
  });

  it('after committed, refuses an older state, a missing manifest or an error, never falling back to legacy', async () => {
    const userHash = 'd'.repeat(64);
    rememberAccountKey(userHash, { key: new Uint8Array(32).fill(7), keyEpoch: 1, accountKeyId: KEY_ID });
    const { identity } = identityFor(userHash, [
      reply(200, { storageEpoch: 'committed', manifest: manifest('committed') }),
      reply(200, { storageEpoch: 'migrating', manifest: manifest('migrating') }),
      reply(200, { storageEpoch: 'legacy', manifest: null }),
      reply(503, { error: 'Chat storage is unavailable.', code: 'STORAGE_UNAVAILABLE' }),
      reply(200, { storageEpoch: 'legacy', manifest: null }),
    ]);
    expect((await getChatKeyring(identity)).writeFormat).toBe('account');
    expect(await deviceKeyStore.loadPin(userHash)).toEqual({ accountKeyId: KEY_ID, storageEpoch: 'committed' });
    invalidateChatKeyring(userHash);
    await expect(getChatKeyring(identity)).rejects.toBeInstanceOf(StorageRegressedError);
    await expect(loadAccountKeysState(identity, true)).rejects.toBeInstanceOf(StorageRegressedError);
    await expect(loadAccountKeysState(identity, true)).rejects.toEqual(expect.objectContaining({ status: 503, code: 'STORAGE_UNAVAILABLE' }));
    // The user confirms a rollback made on another device: only then is legacy accepted.
    await deviceKeyStore.savePin(userHash, null);
    expect((await loadAccountKeysState(identity, true)).storageEpoch).toBe('legacy');
    forgetAccountKey(userHash);
  });

  it('writes the wallet format while migrating without the account key, and is locked after commit', async () => {
    const userHash = 'e'.repeat(64);
    const { identity } = identityFor(userHash, [
      reply(200, { storageEpoch: 'migrating', manifest: manifest('migrating') }),
      reply(404, { error: 'Not found' }), // no history yet: this device may create its chat key
      reply(200, { storageEpoch: 'migrating', manifest: manifest('migrating', { rollbackPending: true }) }),
      reply(200, { storageEpoch: 'committed', manifest: manifest('committed') }),
    ]);
    const migrating = await getChatKeyring(identity);
    expect(migrating).toMatchObject({ account: null, writeFormat: 'legacy' });
    expect(migrating.walletWrapKey).toHaveLength(32);

    rememberAccountKey(userHash, { key: new Uint8Array(32).fill(9), keyEpoch: 1, accountKeyId: KEY_ID });
    // A rollback in progress turns writes back to the wallet format even with the account key.
    expect((await getChatKeyring(identity)).writeFormat).toBe('legacy');
    forgetAccountKey(userHash);
    await expect(getChatKeyring(identity)).rejects.toBeInstanceOf(AccountKeyLockedError);
  });

  it('reports storage errors with their status and code', async () => {
    const { identity } = identityFor('f'.repeat(64), [reply(403, { error: 'Invalid wallet auth', code: 'BODY_MISMATCH' })]);
    await expect(accountKeyTransport(identity).transition('retire', 3)).rejects.toEqual(
      Object.assign(new StorageApiError('Invalid wallet auth', 403, 'BODY_MISMATCH'), {})
    );
  });

  it('binds a wallet to the first account it sees and refuses another account for it', async () => {
    const walletAddress = '0x00000000000000000000000000000000000000a1';
    const first = identityFor('1'.repeat(64), [reply(200, { storageEpoch: 'legacy', manifest: null })]);
    await loadAccountKeysState({ ...first.identity, walletAddress }, true);
    const other = identityFor('2'.repeat(64), [reply(200, { storageEpoch: 'legacy', manifest: null })]);
    await expect(loadAccountKeysState({ ...other.identity, walletAddress }, true)).rejects.toBeInstanceOf(AccountIdentityChangedError);
    // Refused before any request.
    expect(other.sent).toHaveLength(0);
  });

  it('keeps refusing an older state after sign-out removes the device records, until a rollback is confirmed', async () => {
    const walletAddress = '0x00000000000000000000000000000000000000a2';
    const userHash = '3'.repeat(64);
    const { identity } = identityFor(userHash, [reply(200, { storageEpoch: 'committed', manifest: manifest('committed') })]);
    await loadAccountKeysState({ ...identity, walletAddress }, true);
    // Sign-out removes the account key; this device also lost its device pin. Then the app restarts.
    mockSecureItems.delete(`accountKey.${userHash}`);
    mockSecureItems.delete(`epochPin.${userHash}`);
    let fresh: { client: typeof import('@/lib/chat/accountKeysClient'); store: typeof import('@/lib/chat/deviceKeyStore') } | undefined;
    jest.isolateModules(() => {
      fresh = { client: require('@/lib/chat/accountKeysClient'), store: require('@/lib/chat/deviceKeyStore') };
    });
    const later = identityFor(userHash, [
      reply(200, { storageEpoch: 'legacy', manifest: null }),
      reply(200, { storageEpoch: 'legacy', manifest: null }),
    ]);
    await expect(fresh!.client.loadAccountKeysState({ ...later.identity, walletAddress }, true)).rejects.toThrow(/older state/);
    // The user confirms a rollback made on another device: the wallet pin follows.
    await fresh!.store.deviceKeyStore.savePin(userHash, null);
    await expect(fresh!.client.loadAccountKeysState({ ...later.identity, walletAddress }, true)).resolves.toMatchObject({ storageEpoch: 'legacy' });
  });

  it('runs storage-state loads for one wallet one at a time', async () => {
    const walletAddress = '0x00000000000000000000000000000000000000a3';
    const order: string[] = [];
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let calls = 0;
    const fetchImpl = jest.fn(async () => {
      const call = ++calls;
      order.push(`start ${call}`);
      if (call === 1) await gate;
      order.push(`end ${call}`);
      return reply(200, { storageEpoch: 'legacy', manifest: null });
    }) as unknown as typeof fetch;
    const identity = { walletAddress, userHash: '4'.repeat(64), signMessage: async () => `0x${'11'.repeat(65)}`, fetchImpl };
    const first = loadAccountKeysState(identity, true);
    const second = loadAccountKeysState(identity, true);
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(order).toEqual(['start 1']);
    release();
    await Promise.all([first, second]);
    expect(order).toEqual(['start 1', 'end 1', 'start 2', 'end 2']);
  });

  it('accepts its own reopened rollback only while its runner runs, or once a resume was confirmed', async () => {
    const userHash = '5'.repeat(64);
    const token = 'ab'.repeat(32);
    const tokenHash = bytesToHex(sha256(new Uint8Array(32).fill(0xab)));
    const reopened = (hash: string) => reply(200, { storageEpoch: 'migrating', manifest: manifest('migrating', { rollbackPending: true, rollbackTokenHash: hash }) });
    const { identity } = identityFor(userHash, [
      reply(200, { storageEpoch: 'committed', manifest: manifest('committed') }),
      ...Array.from({ length: 6 }, () => reopened(tokenHash)),
      reopened('c'.repeat(64)),
    ]);
    await loadAccountKeysState(identity, true);
    // No token on this device: another device's rollback, or a replayed manifest.
    await expect(loadAccountKeysState(identity, true)).rejects.toMatchObject({ name: 'StorageRegressedError' });
    // This device's own rollback, interrupted after its reopen: nothing is saved, and chat saves never
    // switch to the wallet format, until the user resumes it.
    const createdAt = Date.now();
    await rollbackTokens.save(userHash, { token, tokenHash, accountKeyId: KEY_ID, createdAt });
    await expect(loadAccountKeysState(identity, true)).rejects.toMatchObject({
      name: 'RollbackPendingError',
      startedAt: createdAt,
      state: { storageEpoch: 'migrating' },
    });
    // While its runner runs, the reopened state is accepted, and the pin is kept until it completes.
    await expect(runOwnRollback(userHash, false, () => loadAccountKeysState(identity, true))).resolves.toMatchObject({ storageEpoch: 'migrating' });
    expect(await deviceKeyStore.loadPin(userHash)).toEqual({ accountKeyId: KEY_ID, storageEpoch: 'committed' });
    await expect(loadAccountKeysState(identity, true)).rejects.toBeInstanceOf(RollbackPendingError);
    // Once the user confirmed resuming it, for the rest of this session.
    await runOwnRollback(userHash, true, async () => undefined);
    await expect(loadAccountKeysState(identity, true)).resolves.toMatchObject({ storageEpoch: 'migrating' });
    // An expired token, or a manifest reopened under another token, is refused.
    await rollbackTokens.save(userHash, { token, tokenHash, accountKeyId: KEY_ID, createdAt: Date.now() - 25 * 60 * 60 * 1000 });
    await expect(loadAccountKeysState(identity, true)).rejects.toMatchObject({ name: 'StorageRegressedError' });
    await rollbackTokens.save(userHash, { token, tokenHash, accountKeyId: KEY_ID, createdAt: Date.now() });
    await expect(loadAccountKeysState(identity, true)).rejects.toMatchObject({ name: 'StorageRegressedError' });
  });

  it('drops its rollback token once storage reports a commit for that key', async () => {
    const userHash = '6'.repeat(64);
    const record = { token: 'cd'.repeat(32), tokenHash: bytesToHex(sha256(new Uint8Array(32).fill(0xcd))), createdAt: Date.now() };
    const { identity } = identityFor(userHash, [
      reply(200, { storageEpoch: 'committed', manifest: manifest('committed') }),
      reply(200, { storageEpoch: 'retired', manifest: manifest('retired') }),
    ]);
    // A token for another key is not this commit's business.
    await rollbackTokens.save(userHash, { ...record, accountKeyId: 'e'.repeat(32) });
    await loadAccountKeysState(identity, true);
    expect(await rollbackTokens.load(userHash)).toMatchObject({ accountKeyId: 'e'.repeat(32) });
    await rollbackTokens.save(userHash, { ...record, accountKeyId: KEY_ID });
    await loadAccountKeysState(identity, true);
    expect(await rollbackTokens.load(userHash)).toBeNull();
    expect(mockSecureItems.has(`rollbackToken.${userHash}`)).toBe(false);
  });

  it('treats legacy under its pin as its own completed rollback only with its fresh token for that key', async () => {
    const userHash = '7'.repeat(64);
    const token = 'ef'.repeat(32);
    const tokenHash = bytesToHex(sha256(new Uint8Array(32).fill(0xef)));
    const legacy = () => reply(200, { storageEpoch: 'legacy', manifest: null });
    const { identity, sent } = identityFor(userHash, [
      reply(200, { storageEpoch: 'committed', manifest: manifest('committed') }),
      ...Array.from({ length: 6 }, legacy),
    ]);
    await loadAccountKeysState(identity, true);
    await deviceKeyStore.save(userHash, { key: new Uint8Array(32).fill(7), keyEpoch: 1, accountKeyId: KEY_ID });
    // Without a token, or with one for another key: a regression like any other.
    await expect(loadAccountKeysState(identity, true)).rejects.toMatchObject({ name: 'StorageRegressedError' });
    await rollbackTokens.save(userHash, { token, tokenHash, accountKeyId: 'e'.repeat(32), createdAt: Date.now() });
    await expect(loadAccountKeysState(identity, true)).rejects.toMatchObject({ name: 'StorageRegressedError' });
    // Its own fresh token: the rollback completed and its final response was lost. Still not
    // accepted silently...
    await rollbackTokens.save(userHash, { token, tokenHash, accountKeyId: KEY_ID, createdAt: Date.now() });
    await expect(loadAccountKeysState(identity, true)).rejects.toMatchObject({ name: 'RollbackPendingError', state: { storageEpoch: 'legacy' } });
    // ...until the user finishes it: once storage confirms legacy (verifyLegacy, refused while
    // account-format data is stored), the runner drops the pin, the device record and the token.
    await rollbackAccountKeyMigration({
      userHash,
      transport: accountKeyTransport(identity),
      walletWrapKey: async () => new Uint8Array(32),
      deviceStore: deviceKeyStore,
      rollbackTokens,
    });
    expect(new URL(sent[sent.length - 1].url).searchParams.get('verifyLegacy')).toBe('1');
    expect(await deviceKeyStore.loadPin(userHash)).toBeNull();
    expect(await deviceKeyStore.load(userHash)).toBeNull();
    expect(await rollbackTokens.load(userHash)).toBeNull();
    await expect(loadAccountKeysState(identity, true)).resolves.toMatchObject({ storageEpoch: 'legacy' });
  });

  it('resends a request refused with 429 after the wait the server asked for, freshly signed', async () => {
    const userHash = 'c1'.repeat(32);
    const limited = {
      status: 429,
      headers: { get: (name: string) => (name.toLowerCase() === 'retry-after' ? '2' : null) },
      text: async () => JSON.stringify({ error: 'Too many signed requests. Retry later.', code: 'RATE_LIMITED' }),
    };
    const { identity, sent } = identityFor(userHash, [limited as unknown as ReturnType<typeof reply>, reply(200, { storageEpoch: 'legacy', manifest: null })]);
    const waits: number[] = [];
    const shown: number[] = [];
    const transport = accountKeyTransport(identity, { sleep: async (ms) => void waits.push(ms), onRateLimited: (seconds) => void shown.push(seconds) });
    await expect(transport.getState()).resolves.toMatchObject({ storageEpoch: 'legacy' });
    // No retryAfter in the body: the Retry-After header says how long.
    expect(shown).toEqual([2]);
    expect(waits).toEqual([2000]);
    expect(sent).toHaveLength(2);
    expect(sent[1].headers['x-pryv-tee-auth-message']).not.toBe(sent[0].headers['x-pryv-tee-auth-message']);
  });

  it('waits out one short rate limit with a notice, and otherwise fails at once without holding the wallet\'s queue', async () => {
    const userHash = 'c3'.repeat(32);
    const limited = (retryAfter: number) => reply(429, { error: 'Too many signed requests. Retry later.', code: 'RATE_LIMITED', retryAfter });
    const { identity, sent } = identityFor(userHash, [
      limited(1),
      reply(200, { storageEpoch: 'legacy', manifest: null }),
      limited(660),
      reply(200, { storageEpoch: 'legacy', manifest: null }),
    ]);
    const show = Toast.show as jest.Mock;
    show.mockClear();
    await expect(loadAccountKeysState(identity, true)).resolves.toMatchObject({ storageEpoch: 'legacy' });
    expect(show).toHaveBeenCalledWith(expect.objectContaining({ text2: 'Retrying in 1 s.' }));
    // Eleven minutes asked: no wait, an error that says how long, and the next load goes through.
    const started = Date.now();
    await expect(loadAccountKeysState(identity, true)).rejects.toMatchObject({ status: 429, message: 'Chat storage is busy. Try again in 660 s.' });
    await expect(loadAccountKeysState(identity, true)).resolves.toMatchObject({ storageEpoch: 'legacy' });
    expect(Date.now() - started).toBeLessThan(1000);
    expect(sent).toHaveLength(4);
  });

  it('pages the indexed export, verifies legacy on request, and deletes pre-V2 plaintext through the bound V2 route', async () => {
    const userHash = 'c2'.repeat(32);
    const page = (chatIds: string[], nextCursor: string | null, history: boolean) =>
      reply(200, {
        format: 'pryv.indexed_encrypted_chat_export.v1',
        history: history ? { cid: 'history', document: { revision: 1 } } : null,
        chats: chatIds.map((chatId) => ({ chatId, cid: chatId, document: { chatId } })),
        missingChatIds: [],
        nextCursor,
      });
    const { identity, sent } = identityFor(userHash, [
      page(['chat-1', 'chat-2'], 'cursor-2', true),
      page(['chat-3'], null, false),
      reply(503, { error: 'Account-key settings could not be read. Try again.', code: 'STORAGE_UNAVAILABLE' }),
      reply(200, { deleted: true }),
    ]);
    const transport = accountKeyTransport(identity);
    const joined = await transport.exportIndexed();
    expect(joined.chats.map((chat) => chat.chatId)).toEqual(['chat-1', 'chat-2', 'chat-3']);
    expect(joined.history).toMatchObject({ cid: 'history' });
    const queries = sent.slice(0, 2).map((request) => Object.fromEntries(new URL(request.url).searchParams));
    expect(queries).toEqual([
      { userId: userHash, inventory: 'indexed', limit: '200' },
      { userId: userHash, inventory: 'indexed', limit: '200', cursor: 'cursor-2' },
    ]);

    await expect(transport.getState(true)).rejects.toMatchObject({ status: 503, code: 'STORAGE_UNAVAILABLE' });
    expect(new URL(sent[2].url).searchParams.get('verifyLegacy')).toBe('1');

    await transport.deletePlaintextChats();
    const cleanup = sent[3];
    expect(cleanup.method).toBe('DELETE');
    expect(new URL(cleanup.url).pathname).toBe('/v2/chats');
    expect(JSON.parse(cleanup.body!)).toEqual({ userId: userHash, scope: 'plaintext' });
    expect(cleanup.headers['x-pryv-tee-auth-message']).toBe(
      `Pryv TEE | action=chats_delete_v2 | nonce=${cleanup.headers['x-pryv-tee-auth-message'].match(/nonce=([^ |]+)/)![1]} | ts=2026-12-21T00:00:00.000Z | body=${bytesToHex(sha256(utf8ToBytes(cleanup.body!)))}`
    );
  });

  it('uses the higher of the device pin and the wallet pin, and refuses pins for different keys', async () => {
    const userHash = '8'.repeat(64);
    const committed = () => reply(200, { storageEpoch: 'committed', manifest: manifest('committed') });
    const { identity } = identityFor(userHash, [reply(200, { storageEpoch: 'legacy', manifest: null }), committed(), committed()]);
    await loadAccountKeysState(identity, true);
    await deviceKeyStore.savePin(userHash, { accountKeyId: KEY_ID, storageEpoch: 'committed' });
    // The wallet pin already saw retired: committed is older.
    await bindWalletPin(identity.walletAddress, { userHash, pin: { accountKeyId: KEY_ID, storageEpoch: 'retired' } });
    expect(await deviceKeyStore.loadPin(userHash)).toEqual({ accountKeyId: KEY_ID, storageEpoch: 'retired' });
    await expect(loadAccountKeysState(identity, true)).rejects.toMatchObject({ name: 'StorageRegressedError' });
    // A wallet pin for another key than the device pin.
    await bindWalletPin(identity.walletAddress, { userHash, pin: { accountKeyId: 'f'.repeat(32), storageEpoch: 'committed' } });
    await expect(deviceKeyStore.loadPin(userHash)).rejects.toBeInstanceOf(StorageRegressedError);
    await expect(loadAccountKeysState(identity, true)).rejects.toBeInstanceOf(StorageRegressedError);
  });

  it('refuses an account already bound to another wallet on this device', async () => {
    const userHash = '9'.repeat(64);
    const first = identityFor(userHash, [reply(200, { storageEpoch: 'legacy', manifest: null })]);
    await loadAccountKeysState(first.identity, true);
    const other = identityFor(userHash, []);
    const walletAddress = '0x00000000000000000000000000000000000000b1';
    await expect(loadAccountKeysState({ ...other.identity, walletAddress }, true)).rejects.toBeInstanceOf(AccountIdentityChangedError);
    // Refused before any request, and the other wallet is not bound.
    expect(other.sent).toHaveLength(0);
    const fresh = identityFor('a'.repeat(64), [reply(200, { storageEpoch: 'legacy', manifest: null })]);
    await expect(loadAccountKeysState({ ...fresh.identity, walletAddress }, true)).resolves.toMatchObject({ storageEpoch: 'legacy' });
  });
});
