import fs from 'fs';
import path from 'path';
import { sha256 } from '@noble/hashes/sha2';
import { bytesToHex, hexToBytes, randomBytes, utf8ToBytes } from '@noble/hashes/utils';
import vectors from './fixtures/account-keys-v1-vectors.json';
import {
  AccountKeyLockedError,
  chatKeyringFor,
  checkStorageState,
  createStorageTransport,
  formatRecoveryKey,
  INDEXED_EXPORT_FORMAT,
  migrateToAccountKey,
  parseRecoveryKey,
  prepareAccountKeySetup,
  replaceRecoveryKey,
  retireWalletKey,
  cancelRollback,
  rollbackAccountKeyMigration,
  RollbackResumeRequiredError,
  rollbackTokenHash,
  StorageApiError,
  StorageRegressedError,
  unlockAccountKey,
  unwrapAccountKey,
  wrapAccountKey,
  type AccountKeyManifest,
  type AccountKeysState,
  type AccountKeyWrap,
  type DeviceKeyStore,
  type EpochPin,
  type RollbackTokenRecord,
  type RollbackTokenStore,
  type StorageRequest,
} from '@/lib/chat/accountKeys';
import {
  accountKeyWrapAad,
  chatFieldAad,
  decryptChatDocument,
  decryptChatHistoryDocument,
  documentKeyAad,
  encryptChatDocument,
  encryptChatHistoryDocument,
  historyTitleAad,
  type AccountKeyMaterial,
  type ChatKeyring,
  type EncryptedChatDocumentV2,
  type EncryptedChatHistoryDocumentV2,
  type PlainChatDocumentV2,
  type PlainChatHistoryDocumentV2,
} from '@/lib/chat/encryptedV2';

jest.mock('expo-secure-store', () => {
  const items = new Map<string, string>();
  return {
    AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY: 1,
    items,
    getItemAsync: jest.fn(async (key: string, options: { keychainService: string }) => items.get(`${options.keychainService}/${key}`) ?? null),
    setItemAsync: jest.fn(async (key: string, value: string, options: { keychainService: string }) => {
      items.set(`${options.keychainService}/${key}`, value);
    }),
    deleteItemAsync: jest.fn(async (key: string, options: { keychainService: string }) => {
      items.delete(`${options.keychainService}/${key}`);
    }),
  };
});

// Port of pryv-chat-ui lib/chat/account-keys.node.test.ts. The vectors file is shared with the
// web client and the TEE: tests/local/account-keys-v1-vectors.json in pryv-chat-ui.
const VECTORS_SHA256 = '2a8d4ceea22c6bca8a20e5dfba21a085bc3ec1829bb50b6fdcd86c6f79c29eff';
const FIXTURE = path.resolve(__dirname, 'fixtures/account-keys-v1-vectors.json');
const WEB_VECTORS = path.resolve(__dirname, '../../pryv-chat-ui/tests/local/account-keys-v1-vectors.json');

const digest = (label: string) => sha256(utf8ToBytes(`pryv account-key vectors: ${label}`));
const clone = <T,>(value: T): T => JSON.parse(JSON.stringify(value));

/** Deterministic randomness that records each draw in order (the reference client's generator). */
function recordingRandom(seed: string) {
  const draws: string[] = [];
  let counter = 0;
  return {
    draws,
    random(length: number) {
      const out = new Uint8Array(length);
      for (let offset = 0; offset < length; offset += 32) {
        out.set(digest(`${seed}:${counter++}`).slice(0, Math.min(32, length - offset)), offset);
      }
      draws.push(bytesToHex(out));
      return out;
    },
  };
}

// The reference client records each random draw; replaying them reproduces the bytes.
function replay(draws: string[]) {
  let index = 0;
  return (length: number) => {
    const bytes = hexToBytes(draws[index++]);
    expect(bytes.length).toBe(length);
    return bytes;
  };
}

const vectorChat: PlainChatDocumentV2 = {
  chatId: '6f1c2b4e-8d3a-4b5f-9e7a-1c2d3e4f5a6b',
  revision: 3,
  createdAt: 1766000000000,
  updatedAt: 1766000005000,
  parentChatId: null,
  branchedFromMessageId: null,
  messages: [
    { id: 'message-0001', role: 'user', createdAt: 1766000000000, content: 'Grüße! Is [PERSON_1] free?' },
    {
      id: 'message-é-0002',
      role: 'assistant',
      createdAt: 1766000005000,
      content: 'Yes 👋, [PERSON_1] is free at noon.',
      summary: 'Availability confirmed',
    },
  ],
  piiParameters: { '[PERSON_1]': 'Ada Lovelace' },
};

const vectorHistory: PlainChatHistoryDocumentV2 = {
  revision: 7,
  createdAt: 1766000000000,
  updatedAt: 1766000005000,
  items: [
    {
      id: vectorChat.chatId,
      title: 'Grüße! Is [PERSON_1] free?',
      createdAt: 1766000000000,
      updatedAt: 1766000005000,
      parentChatId: null,
      branchedFromMessageId: null,
      isPinned: true,
      pinnedAt: 1766000001000,
    },
    {
      id: '0a9b8c7d-6e5f-4a3b-8c1d-2e3f4a5b6c7d',
      title: 'Second chat',
      createdAt: 1765000000000,
      updatedAt: 1765000000000,
      parentChatId: null,
      branchedFromMessageId: null,
      isPinned: false,
      pinnedAt: null,
    },
  ],
};

// Same construction as the reference test, so the whole file is compared field by field.
function buildVectors() {
  const inputs = {
    userHash: bytesToHex(digest('user hash')),
    accountKey: bytesToHex(digest('account key')),
    keyEpoch: 1,
    accountKeyId: bytesToHex(digest('account key id')).slice(0, 32),
    recoveryKey: bytesToHex(digest('recovery key')),
  };
  const account: AccountKeyMaterial = { key: hexToBytes(inputs.accountKey), keyEpoch: inputs.keyEpoch, accountKeyId: inputs.accountKeyId };
  const keyring: ChatKeyring = { userHash: inputs.userHash, account, writeFormat: 'account' };
  const wrapRandom = recordingRandom('wraps');
  const recovery = wrapAccountKey(inputs.userHash, account, hexToBytes(inputs.recoveryKey), wrapRandom.random);
  const chatRandom = recordingRandom('chat');
  const chat = encryptChatDocument({ ...vectorChat, userWrapKey: keyring, random: chatRandom.random });
  const historyRandom = recordingRandom('history');
  const history = encryptChatHistoryDocument({ ...vectorHistory, userWrapKey: keyring, random: historyRandom.random });
  const swap = <T,>(items: T[], field: keyof T) => {
    const copy = clone(items);
    [copy[0][field], copy[1][field]] = [copy[1][field], copy[0][field]];
    return copy;
  };
  return {
    spec: 'docs/ACCOUNT_KEYS.md',
    version: 1,
    inputs,
    wraps: {
      recovery: { aad: accountKeyWrapAad(inputs.userHash, 1, inputs.accountKeyId, 'recovery', recovery.wrapId), wrap: recovery },
      randomStream: wrapRandom.draws,
    },
    chat: {
      plaintext: vectorChat,
      documentKey: chatRandom.draws[0],
      aads: {
        documentKey: documentKeyAad(inputs.userHash, account, 'chat', vectorChat.chatId, 3),
        fields: [
          chatFieldAad(vectorChat.chatId, 'message-0001', 'user', 'content'),
          chatFieldAad(vectorChat.chatId, 'message-é-0002', 'assistant', 'content'),
          chatFieldAad(vectorChat.chatId, 'message-é-0002', 'assistant', 'summary'),
          chatFieldAad(vectorChat.chatId, '', '', 'piiParameters'),
        ],
      },
      randomStream: chatRandom.draws,
      document: chat,
    },
    history: {
      plaintext: vectorHistory,
      documentKey: historyRandom.draws[0],
      aads: {
        documentKey: documentKeyAad(inputs.userHash, account, 'history', '', 7),
        fields: vectorHistory.items.map((item) => historyTitleAad(item.id)),
      },
      randomStream: historyRandom.draws,
      document: history,
    },
    tampered: [
      { name: 'role flipped', kind: 'chat', document: { ...chat, messages: [{ ...chat.messages[0], role: 'assistant' }, chat.messages[1]] } },
      { name: 'contents swapped', kind: 'chat', document: { ...chat, messages: swap(chat.messages, 'content') } },
      { name: 'revision relabelled', kind: 'chat', document: { ...chat, revision: 4 } },
      { name: 'moved to another chat', kind: 'chat', document: { ...chat, chatId: vectorHistory.items[1].id } },
      { name: 'other account key id', kind: 'chat', document: { ...chat, accountKeyId: 'f'.repeat(32) } },
      { name: 'titles swapped', kind: 'history', document: { ...history, items: swap(history.items, 'title') } },
    ],
  };
}

describe('account-key vectors (docs/ACCOUNT_KEYS.md section 13)', () => {
  const { inputs } = vectors;
  const account: AccountKeyMaterial = { key: hexToBytes(inputs.accountKey), keyEpoch: inputs.keyEpoch, accountKeyId: inputs.accountKeyId };
  const keyring: ChatKeyring = { userHash: inputs.userHash, account, writeFormat: 'account' };
  const chatPlain = vectors.chat.plaintext as PlainChatDocumentV2;
  const historyPlain = vectors.history.plaintext as PlainChatHistoryDocumentV2;
  const chatId = chatPlain.chatId;

  it('is the published vectors file', () => {
    const bytes = new Uint8Array(fs.readFileSync(FIXTURE));
    expect(bytesToHex(sha256(bytes))).toBe(VECTORS_SHA256);
    if (fs.existsSync(WEB_VECTORS)) expect(bytesToHex(sha256(new Uint8Array(fs.readFileSync(WEB_VECTORS))))).toBe(VECTORS_SHA256);
  });

  it('rebuilds the whole file byte for byte from the reference inputs and generator', () => {
    expect(clone(buildVectors())).toEqual(vectors);
    // The recovery key is the only key that wraps the account key.
    expect(Object.keys(vectors.wraps).sort()).toEqual(['randomStream', 'recovery']);
  });

  it('rebuilds every AAD string and re-encrypts every envelope from the recorded draws', () => {
    expect(accountKeyWrapAad(inputs.userHash, 1, inputs.accountKeyId, 'recovery', vectors.wraps.recovery.wrap.wrapId)).toBe(vectors.wraps.recovery.aad);
    expect(Buffer.from(vectors.wraps.recovery.wrap.aad, 'base64url').toString('utf8')).toBe(vectors.wraps.recovery.aad);
    expect(documentKeyAad(inputs.userHash, account, 'chat', chatId, chatPlain.revision)).toBe(vectors.chat.aads.documentKey);
    expect(documentKeyAad(inputs.userHash, account, 'history', '', historyPlain.revision)).toBe(vectors.history.aads.documentKey);
    const [user, assistant] = chatPlain.messages;
    expect([
      chatFieldAad(chatId, user.id, user.role, 'content'),
      chatFieldAad(chatId, assistant.id, assistant.role, 'content'),
      chatFieldAad(chatId, assistant.id, assistant.role, 'summary'),
      chatFieldAad(chatId, '', '', 'piiParameters'),
    ]).toEqual(vectors.chat.aads.fields);
    expect(vectors.chat.aads.fields[1]).toBe('["pryv.chat-field",1,"6f1c2b4e-8d3a-4b5f-9e7a-1c2d3e4f5a6b","message-é-0002","assistant","content"]');
    expect(historyPlain.items.map((item) => historyTitleAad(item.id))).toEqual(vectors.history.aads.fields);

    expect(wrapAccountKey(inputs.userHash, account, hexToBytes(inputs.recoveryKey), replay(vectors.wraps.randomStream))).toEqual(vectors.wraps.recovery.wrap);
    expect(vectors.chat.randomStream[0]).toBe(vectors.chat.documentKey);
    expect(encryptChatDocument({ ...chatPlain, userWrapKey: keyring, random: replay(vectors.chat.randomStream) })).toEqual(vectors.chat.document);
    expect(vectors.history.randomStream[0]).toBe(vectors.history.documentKey);
    expect(encryptChatHistoryDocument({ ...historyPlain, userWrapKey: keyring, random: replay(vectors.history.randomStream) })).toEqual(vectors.history.document);
  });

  it('unwraps the account key with the recovery wrap and decrypts both documents', () => {
    const manifest = { keyEpoch: 1, accountKeyId: inputs.accountKeyId, wraps: [vectors.wraps.recovery.wrap as AccountKeyWrap] };
    expect(bytesToHex(unwrapAccountKey(inputs.userHash, manifest, hexToBytes(inputs.recoveryKey)).key)).toBe(inputs.accountKey);
    expect(decryptChatDocument(vectors.chat.document as EncryptedChatDocumentV2, keyring, chatId)).toEqual(chatPlain);
    expect(decryptChatHistoryDocument(vectors.history.document as EncryptedChatHistoryDocumentV2, keyring)).toEqual(historyPlain);
  });

  it.each(vectors.tampered)('rejects the tampered document: $name', ({ kind, document }) => {
    expect(() =>
      kind === 'chat'
        ? decryptChatDocument(document as EncryptedChatDocumentV2, keyring, chatId)
        : decryptChatHistoryDocument(document as EncryptedChatHistoryDocumentV2, keyring)
    ).toThrow();
  });
});

describe('account-key keyrings and recovery keys', () => {
  it('reads both formats and writes the format the epoch selects', () => {
    const walletWrapKey = randomBytes(32);
    const account: AccountKeyMaterial = { key: randomBytes(32), keyEpoch: 1, accountKeyId: 'a'.repeat(32) };
    const userHash = 'b'.repeat(64);
    const id = vectorChat.chatId;
    const legacy = encryptChatDocument({ ...vectorChat, userWrapKey: walletWrapKey });
    expect(legacy.keyEpoch).toBeUndefined();
    expect(decryptChatDocument(legacy, walletWrapKey, id)).toEqual(vectorChat);

    const migrating: ChatKeyring = { userHash, walletWrapKey, account, writeFormat: 'legacy' };
    const committed: ChatKeyring = { userHash, account, writeFormat: 'account' };
    expect(encryptChatDocument({ ...vectorChat, userWrapKey: migrating }).keyEpoch).toBeUndefined();
    const converted = encryptChatDocument({ ...vectorChat, userWrapKey: committed });
    expect(converted.accountKeyId).toBe(account.accountKeyId);
    expect(decryptChatDocument(legacy, migrating, id)).toEqual(vectorChat);
    expect(decryptChatDocument(converted, migrating, id)).toEqual(vectorChat);
    expect(() => decryptChatDocument(converted, walletWrapKey, id)).toThrow(/Unlock your account key/);
    expect(() => decryptChatDocument(legacy, committed, id)).toThrow(/retired wallet key/);
    expect(() => decryptChatDocument(converted, { ...committed, userHash: 'c'.repeat(64) }, id)).toThrow(/Unexpected encrypted field context/);
    // A whole document served for another chat is refused, not shown under the requested id.
    expect(() => decryptChatDocument(converted, committed, 'another-chat')).toThrow(/another chat/);

    // While migrating, a device holding the account key writes it unless a rollback is under way.
    const keysFor = (epoch: 'legacy' | 'migrating' | 'committed', held: AccountKeyMaterial | null, rollback = false) =>
      chatKeyringFor(userHash, epoch, walletWrapKey, held, rollback);
    expect(keysFor('legacy', null).writeFormat).toBe('legacy');
    expect(keysFor('migrating', null).writeFormat).toBe('legacy');
    expect(keysFor('migrating', account).writeFormat).toBe('account');
    expect(keysFor('migrating', account, true).writeFormat).toBe('legacy');
    expect(keysFor('committed', account).writeFormat).toBe('account');
    expect(keysFor('committed', account).walletWrapKey).toBeNull();
    expect(() => encryptChatDocument({ ...vectorChat, userWrapKey: { userHash, writeFormat: 'account' } })).toThrow(/Unlock your account key/);
  });

  it('round-trips recovery keys and only the matching key unwraps', () => {
    const key = randomBytes(32);
    const text = formatRecoveryKey(key);
    expect(text).toMatch(/^[0-9a-f]{64}$/);
    expect(parseRecoveryKey(` ${text.toUpperCase().replace(/(.{8})/g, '$1-')} `)).toEqual(key);
    expect(() => parseRecoveryKey(text.slice(1))).toThrow(/64-digit/);
    const account: AccountKeyMaterial = { key: randomBytes(32), keyEpoch: 1, accountKeyId: 'd'.repeat(32) };
    const wrap = wrapAccountKey('e'.repeat(64), account, key);
    expect(wrap.kind).toBe('recovery');
    const manifest = { keyEpoch: 1, accountKeyId: account.accountKeyId, wraps: [wrap] };
    expect(unwrapAccountKey('e'.repeat(64), manifest, key).key).toEqual(account.key);
    expect(() => unwrapAccountKey('e'.repeat(64), manifest, randomBytes(32))).toThrow(/does not open/);
    expect(() => unwrapAccountKey('f'.repeat(64), manifest, key)).toThrow(/does not open/);
    expect(() => unwrapAccountKey('e'.repeat(64), { ...manifest, wraps: [{ ...wrap, wrapId: '0'.repeat(32) }] }, key)).toThrow(/does not open/);
    const relabelled = { ...wrap, kind: 'wallet' } as unknown as AccountKeyWrap;
    expect(() => unwrapAccountKey('e'.repeat(64), { ...manifest, wraps: [relabelled] }, key)).toThrow(/No recovery wrap/);
  });

  it('refuses an older storage state once a device saw committed or retired', () => {
    const keyId = 'a'.repeat(32);
    const state = (storageEpoch: AccountKeysState['storageEpoch'], accountKeyId = keyId) =>
      ({
        storageEpoch,
        manifest: storageEpoch === 'legacy' ? null : ({ version: 1, revision: 2, storageEpoch, keyEpoch: 1, accountKeyId, wraps: [] } as AccountKeyManifest),
      }) as AccountKeysState;
    expect(checkStorageState(state('legacy'), null)).toBeNull();
    expect(checkStorageState(state('migrating'), null)).toBeNull();
    const committed = checkStorageState(state('committed'), null);
    expect(committed).toEqual({ accountKeyId: keyId, storageEpoch: 'committed' });
    // A withheld manifest, a replayed older one, or one for another key is an error, never legacy.
    for (const older of [state('legacy'), state('migrating'), state('committed', 'b'.repeat(32))]) {
      expect(() => checkStorageState(older, committed)).toThrow(StorageRegressedError);
    }
    const retired = checkStorageState(state('retired'), committed);
    expect(retired).toEqual({ accountKeyId: keyId, storageEpoch: 'retired' });
    expect(() => checkStorageState(state('committed'), retired)).toThrow(StorageRegressedError);
    expect(checkStorageState(state('retired'), retired)).toEqual(retired);
  });
});

// The docs/ACCOUNT_KEYS.md storage rules, in memory (port of the pryv-chat-ui test server).
const USER = '1'.repeat(64);
type Stored = { format: 'legacy' | 'account'; document: any };

const DAY_MS = 24 * 60 * 60 * 1000;

function fakeServer() {
  const store = new Map<string, Stored[]>();
  const actions: { action: string; bindBody?: boolean }[] = [];
  let manifest: any = null;
  let interruptCleanup = false;
  let clock = () => Date.now();
  // Pre-V2 plaintext chats, which only the plaintext-scope delete removes. The list can miss one.
  const plaintext = new Map<string, { messages: unknown[]; unlisted?: boolean }>();
  // Storage withholds the manifest: reads say legacy while account-format versions are stored.
  let withholdManifest = false;
  // 429s to answer before serving: retryAfter in the body, or only in the Retry-After header.
  const rateLimits: { retryAfter?: number; header?: number }[] = [];
  // The export changes under a paged read this many times.
  let exportChanges = 0;
  let exportVersion = 0;
  const epoch = () => manifest?.storageEpoch ?? 'legacy';
  const current = (key: string) => store.get(key)?.[0];
  const ok = (body: unknown) => ({ status: 200, body: clone(body) });
  const fail = (status: number, code: string, details: Record<string, unknown> = {}) => ({ status, body: { error: code, code, ...details } });
  const notFound = { status: 404, body: { error: 'Not found' } };
  const chatIdsIn = (format: Stored['format']) =>
    [...store.keys()]
      .filter((key) => key.startsWith('chat:') && current(key)?.format === format)
      .map((key) => key.slice('chat:'.length))
      .sort();
  const isCurrent = (key: string, revision: number) =>
    current(key)?.format === 'account' && current(key)?.document.accountKeyId === manifest.accountKeyId && current(key)?.document.revision === revision;

  const hashOf = (token: unknown) => (typeof token === 'string' && /^[0-9a-f]{64}$/.test(token) ? bytesToHex(sha256(hexToBytes(token))) : null);

  function write(key: string, document: any, expectedRevision?: number, rollbackToken?: unknown) {
    const format = document.keyEpoch === undefined ? 'legacy' : 'account';
    if (format === 'account' && !manifest) return fail(409, 'ACCOUNT_KEYS_NOT_ACTIVE');
    if (format === 'account' && document.accountKeyId !== manifest.accountKeyId) return fail(409, 'ACCOUNT_KEY_MISMATCH');
    if (format === 'legacy' && ['committed', 'retired'].includes(epoch())) return fail(426, 'UPGRADE_REQUIRED');
    // A wallet-format write never replaces an account-format version, except during a rollback and
    // only with that rollback's token.
    // ...and only within 24 hours of its reopen.
    const tokenFresh = typeof manifest?.rollbackStartedAt === 'number' && clock() - manifest.rollbackStartedAt < DAY_MS;
    if (format === 'legacy' && current(key)?.format === 'account' &&
        !(manifest?.rollbackPending && tokenFresh && hashOf(rollbackToken) === manifest.rollbackTokenHash)) {
      return fail(426, 'UPGRADE_REQUIRED');
    }
    const revision = current(key)?.document.revision ?? 0;
    if ((expectedRevision !== undefined && expectedRevision !== revision) || document.revision <= revision) return fail(409, 'REVISION_CONFLICT');
    store.set(key, [{ format, document: clone(document) }, ...(store.get(key) ?? [])]);
    exportVersion += 1;
    return ok({ revision: document.revision });
  }

  function transition({ transition: name, expectedRevision, inventory, rollbackTokenHash: tokenHash }: any) {
    if (name === 'reopen' && !(typeof tokenHash === 'string' && /^[0-9a-f]{64}$/.test(tokenHash))) return fail(400, 'INVALID_TRANSITION_BODY');
    const allowed: Record<string, string[]> = { commit: ['migrating'], reopen: ['migrating', 'committed'], rollback: ['migrating'], retire: ['committed', 'retired'] };
    if (!allowed[name]?.includes(epoch())) return fail(409, 'INVALID_TRANSITION');
    if (expectedRevision !== manifest.revision) return fail(409, 'REVISION_CONFLICT');
    const advance = (changes: Record<string, unknown>) => {
      manifest = { ...manifest, ...changes, revision: manifest.revision + 1 };
      return ok({ storageEpoch: manifest.storageEpoch, manifest });
    };
    if (name === 'commit') {
      // Listed chats with no stored version (deleted ones) are ignored.
      const stored = (current('history')?.document.items ?? [])
        .map((item: any) => item.id)
        .filter((id: string) => store.has(`chat:${id}`))
        .sort();
      const listed = inventory.chats.map((chat: any) => chat.chatId).sort();
      if (!isCurrent('history', inventory.historyRevision) || JSON.stringify(stored) !== JSON.stringify(listed) ||
          inventory.chats.some((chat: any) => !isCurrent(`chat:${chat.chatId}`, chat.revision))) {
        return fail(409, 'INVENTORY_MISMATCH');
      }
      return advance({ storageEpoch: 'committed', everCommitted: true, rollbackPending: false, rollbackTokenHash: null, rollbackStartedAt: null });
    }
    if (name === 'reopen') {
      return advance({ storageEpoch: 'migrating', rollbackPending: true, rollbackTokenHash: tokenHash, rollbackStartedAt: clock() });
    }
    if (name === 'rollback') {
      const chatIds = chatIdsIn('account');
      const history = current('history')?.format === 'account';
      if (chatIds.length || history) return fail(409, 'ROLLBACK_INCOMPLETE', { chatIds, history });
      for (const [key, versions] of store) store.set(key, versions.filter((v) => v.format === 'legacy'));
      manifest = null;
      return ok({ storageEpoch: 'legacy', manifest: null });
    }
    // Retire never deletes a current version.
    const chatIds = chatIdsIn('legacy');
    const history = current('history')?.format === 'legacy';
    if (chatIds.length || history || plaintext.size) {
      return fail(409, 'RETIRE_INCOMPLETE', { chatIds, history, legacyPlaintext: plaintext.size > 0 });
    }
    if (epoch() === 'committed') {
      manifest = { ...manifest, storageEpoch: 'retired', cleanupPending: true, revision: manifest.revision + 1 };
    } else if (!manifest.cleanupPending) {
      return ok({ storageEpoch: epoch(), manifest });
    }
    if (interruptCleanup) {
      interruptCleanup = false;
      return fail(503, 'STORAGE_UNAVAILABLE');
    }
    for (const [key, versions] of store) store.set(key, versions.filter((v) => v.format === 'account'));
    return advance({ cleanupPending: false });
  }

  const accountDataStored = () => [...store.values()].some((versions) => versions.some((version) => version.format === 'account'));

  const request: StorageRequest = async (method, path, { action, query, body, bindBody }) => {
    actions.push({ action, bindBody });
    const limited = rateLimits.shift();
    if (limited) {
      const { header, retryAfter } = limited;
      return { status: 429, body: { error: 'Too many signed requests. Retry later.', code: 'RATE_LIMITED', ...(retryAfter === undefined ? {} : { retryAfter }) }, ...(header === undefined ? {} : { retryAfter: header }) };
    }
    if (path === '/v2/account-keys' && method === 'GET') {
      if (withholdManifest && manifest) {
        if (query?.verifyLegacy === '1' && accountDataStored()) return fail(503, 'STORAGE_UNAVAILABLE');
        return ok({ storageEpoch: 'legacy', manifest: null });
      }
      return ok({ storageEpoch: epoch(), manifest });
    }
    if (path === '/v2/chats' && method === 'DELETE') {
      if (!bindBody || body?.scope !== 'plaintext') return fail(400, 'UNEXPECTED_DELETE');
      const unconverted = [...plaintext.keys()].filter((id) => !store.has(`chat:${id}`));
      if (unconverted.length) return fail(409, 'PLAINTEXT_NOT_CONVERTED', { chatIds: unconverted });
      plaintext.clear();
      return ok({ deleted: true });
    }
    if (path === '/chat-history') {
      return ok([...plaintext].filter(([, chat]) => !chat.unlisted).map(([id]) => ({ id, title: `Plain ${id}`, updatedAt: 1766000000000 })));
    }
    if (path === '/chat') return ok(plaintext.get(String(query?.chatId)) ?? { messages: [], piiParameters: {} });
    if (path === '/v2/account-keys') {
      const wraps = (body?.manifest as any)?.wraps;
      if (wraps?.length !== 1 || wraps[0].kind !== 'recovery') return fail(400, 'INVALID_MANIFEST');
      if (body?.expectedRevision !== (manifest?.revision ?? 0)) return fail(409, 'REVISION_CONFLICT');
      manifest = manifest
        ? { ...manifest, wraps, revision: manifest.revision + 1 }
        : { ...(body?.manifest as any), revision: 1, storageEpoch: 'migrating' };
      return ok({ storageEpoch: epoch(), manifest });
    }
    if (path === '/v2/storage-epoch') return transition(body);
    if (path === '/v2/chat' && method === 'GET') {
      const document = current(`chat:${query?.chatId}`)?.document;
      return document ? ok({ document }) : notFound;
    }
    if (path === '/v2/chat-history' && method === 'GET') {
      const document = current('history')?.document;
      return document ? ok({ document }) : notFound;
    }
    if (path === '/v2/chat') return write(`chat:${body?.chatId}`, body?.document, body?.expectedRevision as number, body?.rollbackToken);
    if (path === '/v2/chat-history') return write('history', body?.document, body?.expectedRevision as number, body?.rollbackToken);
    if (path === '/v2/chat-export' && query?.inventory === 'indexed') {
      const history = current('history')?.document;
      if (!history) return fail(409, 'NO_HISTORY');
      const ids: string[] = (history?.items ?? []).map((item: any) => item.id);
      // Pages: limit chats each, the cursor naming the next offset and the export it belongs to.
      const limit = query.limit === undefined ? ids.length || 1 : Number(query.limit);
      if (!Number.isInteger(limit) || limit < 1 || limit > 500) return fail(400, 'INVALID_LIMIT');
      const [offsetText, version] = (query.cursor ?? `0:${exportVersion}`).split(':');
      const offset = Number(offsetText);
      if ((query.cursor !== undefined && query.limit === undefined) || !Number.isInteger(offset) || offset < 0) return fail(400, 'INVALID_CURSOR');
      if (Number(version) !== exportVersion) return fail(409, 'EXPORT_CHANGED');
      const pageIds = ids.slice(offset, offset + limit);
      const more = offset + limit < ids.length && query.limit !== undefined;
      const page = {
        format: INDEXED_EXPORT_FORMAT,
        version: 1,
        encrypted: true,
        userId: USER,
        history: offset === 0 ? { cid: 'history', document: history } : null,
        chats: pageIds.filter((id) => store.has(`chat:${id}`)).map((id) => ({ chatId: id, cid: id, document: current(`chat:${id}`)?.document })),
        missingChatIds: pageIds.filter((id) => !store.has(`chat:${id}`)),
        nextCursor: more ? `${offset + limit}:${exportVersion}` : null,
      };
      if (more && exportChanges > 0) {
        exportChanges -= 1;
        exportVersion += 1;
      }
      return ok(page);
    }
    return { status: 404, body: null };
  };
  return {
    request,
    store,
    actions,
    plaintext,
    interruptNextCleanup: () => {
      interruptCleanup = true;
    },
    state: () => ({ epoch: epoch(), manifest }),
    setClock: (next: () => number) => {
      clock = next;
    },
    withholdManifest: (on: boolean) => {
      withholdManifest = on;
    },
    rateLimitNext: (...answers: { retryAfter?: number; header?: number }[]) => {
      rateLimits.push(...answers);
    },
    changeExportBetweenPages: (times: number) => {
      exportChanges = times;
    },
  };
}

function memoryDeviceStore(): Required<DeviceKeyStore> & { records: Map<string, AccountKeyMaterial>; pins: Map<string, EpochPin> } {
  const records = new Map<string, AccountKeyMaterial>();
  const pins = new Map<string, EpochPin>();
  return {
    records,
    pins,
    async load(userHash) {
      const record = records.get(userHash);
      return record ? { ...record, key: record.key.slice() } : null;
    },
    async save(userHash, account) {
      records.set(userHash, { ...account, key: account.key.slice() });
    },
    async clear(userHash) {
      records.delete(userHash);
    },
    async loadPin(userHash) {
      return pins.get(userHash) ?? null;
    },
    async savePin(userHash, pin) {
      if (pin) pins.set(userHash, pin);
      else pins.delete(userHash);
    },
  };
}

function plainChat(index: number, text: string): PlainChatDocumentV2 {
  return {
    chatId: `chat-${index}-0000-0000`,
    revision: 1,
    createdAt: 1766000000000 + index,
    updatedAt: 1766000000000 + index,
    parentChatId: null,
    branchedFromMessageId: null,
    messages: [{ id: `message-${index}-user`, role: 'user', createdAt: 1766000000000, content: text }],
    piiParameters: {},
  };
}

async function seedLegacy(server: ReturnType<typeof fakeServer>, walletWrapKey: Uint8Array) {
  const transport = createStorageTransport(USER, server.request);
  const chats = [1, 2, 3].map((index) => plainChat(index, `Chat ${index}`));
  for (const chat of chats) await transport.putChat(chat.chatId, encryptChatDocument({ ...chat, userWrapKey: walletWrapKey }), 0);
  const history: PlainChatHistoryDocumentV2 = {
    revision: 1,
    createdAt: 1766000000000,
    updatedAt: 1766000000000,
    items: chats.map((chat) => ({ id: chat.chatId, title: `Title ${chat.chatId}`, createdAt: chat.createdAt, updatedAt: chat.updatedAt, isPinned: false, pinnedAt: null })),
  };
  await transport.putHistory(encryptChatHistoryDocument({ ...history, userWrapKey: walletWrapKey }), 0);
  return { transport, chats };
}

function readAll(server: ReturnType<typeof fakeServer>, keys: Uint8Array | ChatKeyring) {
  return [...server.store]
    .filter(([key]) => key.startsWith('chat:'))
    .map(([key, versions]) => decryptChatDocument(versions[0].document, keys, key.slice('chat:'.length)).messages[0].content)
    .sort();
}

function historyIds(server: ReturnType<typeof fakeServer>, keys: Uint8Array | ChatKeyring) {
  const history = server.store.get('history')?.[0].document;
  return decryptChatHistoryDocument(history, keys).items.map((item) => item.id).sort();
}

const manifestOf = (state: AccountKeysState) => {
  expect(state.manifest).toBeTruthy();
  return state.manifest as AccountKeyManifest;
};
const upgradeRequired = expect.objectContaining({ status: 426, code: 'UPGRADE_REQUIRED' });

describe('account-key migration runner', () => {
  it('survives a crash, resumes idempotently, and needs the typed-back recovery key', async () => {
    const server = fakeServer();
    const walletWrapKey = randomBytes(32);
    const { transport, chats } = await seedLegacy(server, walletWrapKey);
    const device = memoryDeviceStore();
    const setup = prepareAccountKeySetup();
    const base = { userHash: USER, transport, walletWrapKey: async () => walletWrapKey, deviceStore: device };

    await expect(migrateToAccountKey({ ...base, setup, confirmation: '00'.repeat(32) })).rejects.toThrow(/does not match/);
    expect(server.state().epoch).toBe('legacy');

    let writes = 0;
    const crashing = createStorageTransport(USER, async (method, path, options) => {
      if (path === '/v2/chat' && ++writes === 2) throw new Error('simulated crash');
      return server.request(method, path, options);
    });
    await expect(migrateToAccountKey({ ...base, transport: crashing, setup, confirmation: formatRecoveryKey(setup.recoveryKey) }))
      .rejects.toThrow(/simulated crash/);
    expect(server.state().epoch).toBe('migrating');
    expect(server.state().manifest.wraps.map((wrap: AccountKeyWrap) => wrap.kind)).toEqual(['recovery']);
    expect([...server.store.values()].filter((v) => v[0].format === 'account')).toHaveLength(1);
    // A stale wallet-format write cannot replace the converted chat.
    await expect(transport.putChat(chats[0].chatId, encryptChatDocument({ ...chats[0], revision: 3, userWrapKey: walletWrapKey }), 2))
      .rejects.toEqual(upgradeRequired);

    const committed = await migrateToAccountKey(base);
    expect(committed.storageEpoch).toBe('committed');
    expect(committed.manifest?.everCommitted).toBe(true);
    expect(committed.manifest?.wraps.map((wrap) => wrap.kind)).toEqual(['recovery']);
    expect([...server.store.values()].every((versions) => versions[0].format === 'account')).toBe(true);
    const keyring: ChatKeyring = { userHash: USER, account: await device.load(USER), writeFormat: 'account' };
    expect(readAll(server, keyring)).toEqual(['Chat 1', 'Chat 2', 'Chat 3']);
    expect((await migrateToAccountKey(base)).storageEpoch).toBe('committed');
    // The manifest write and each transition are signed as their own action, bound to the body.
    for (const action of ['account_keys_write', 'storage_epoch_commit']) {
      expect(server.actions.some((entry) => entry.action === action && entry.bindBody === true)).toBe(true);
    }
    expect(server.actions.every(({ action }) => action !== 'storage_epoch_write')).toBe(true);
    // Every write is body-bound: chat and history writes as well.
    const writeActions = ['account_keys_write', 'chat_write', 'chat_history_write'];
    expect(server.actions.filter(({ action }) => writeActions.includes(action) || action.startsWith('storage_epoch_')).every(({ bindBody }) => bindBody === true)).toBe(true);
    expect(server.actions.filter(({ bindBody }) => bindBody).every(({ action }) => writeActions.includes(action) || action.startsWith('storage_epoch_'))).toBe(true);
  });

  it('re-converts a concurrent wallet-format write during migration instead of losing it', async () => {
    const server = fakeServer();
    const walletWrapKey = randomBytes(32);
    const { transport, chats } = await seedLegacy(server, walletWrapKey);
    const setup = prepareAccountKeySetup();
    let interfered = false;
    const racing = createStorageTransport(USER, async (method, path, options) => {
      if (method === 'PUT' && path === '/v2/chat' && options.body?.chatId === chats[1].chatId && !interfered) {
        interfered = true;
        const edited = { ...chats[1], revision: 2, messages: [{ ...chats[1].messages[0], content: 'Edited elsewhere' }] };
        await transport.putChat(chats[1].chatId, encryptChatDocument({ ...edited, userWrapKey: walletWrapKey }), 1);
      }
      return server.request(method, path, options);
    });
    const state = await migrateToAccountKey({
      userHash: USER, transport: racing, walletWrapKey: async () => walletWrapKey, deviceStore: memoryDeviceStore(), setup,
      confirmation: formatRecoveryKey(setup.recoveryKey),
    });
    expect(state.storageEpoch).toBe('committed');
    const account = unwrapAccountKey(USER, manifestOf(state), setup.recoveryKey);
    expect(readAll(server, { userHash: USER, account, writeFormat: 'account' })).toEqual(['Chat 1', 'Chat 3', 'Edited elsewhere']);
  });

  it('drops a deleted chat from the history without blocking the migration', async () => {
    const server = fakeServer();
    const walletWrapKey = randomBytes(32);
    const { transport, chats } = await seedLegacy(server, walletWrapKey);
    // Deleted before its history entry was removed.
    server.store.delete(`chat:${chats[1].chatId}`);
    const setup = prepareAccountKeySetup();
    const state = await migrateToAccountKey({
      userHash: USER, transport, walletWrapKey: async () => walletWrapKey, setup, confirmation: formatRecoveryKey(setup.recoveryKey),
    });
    expect(state.storageEpoch).toBe('committed');
    const keyring: ChatKeyring = { userHash: USER, account: setup.account, writeFormat: 'account' };
    expect(historyIds(server, keyring)).toEqual([chats[0].chatId, chats[2].chatId]);
  });

  it.each([false, true])('rolls back by converting everything first, keeping newer edits (after commit: %s)', async (afterCommit) => {
    const server = fakeServer();
    const walletWrapKey = randomBytes(32);
    const { transport, chats } = await seedLegacy(server, walletWrapKey);
    const device = memoryDeviceStore();
    const setup = prepareAccountKeySetup();
    const base = { userHash: USER, transport, walletWrapKey: async () => walletWrapKey, deviceStore: device };
    const expected = ['Chat 1', 'Chat 2', 'Chat 3'];
    if (afterCommit) {
      await migrateToAccountKey({ ...base, setup, confirmation: formatRecoveryKey(setup.recoveryKey) });
      const keyring: ChatKeyring = { userHash: USER, account: setup.account, writeFormat: 'account' };
      device.pins.set(USER, { accountKeyId: setup.account.accountKeyId, storageEpoch: 'committed' });
      const edited = { ...chats[0], revision: 3, messages: [{ ...chats[0].messages[0], content: 'After commit' }] };
      await transport.putChat(chats[0].chatId, encryptChatDocument({ ...edited, userWrapKey: keyring }), 2);
      // A chat the history does not list: only the server can name it.
      const stray = plainChat(9, 'Unindexed');
      await transport.putChat(stray.chatId, encryptChatDocument({ ...stray, userWrapKey: keyring }), 0);
      expected.splice(0, 1, 'After commit');
      expected.push('Unindexed');

      // A dismissed wallet prompt changes nothing: every key is collected before reopen.
      await expect(rollbackAccountKeyMigration({
        ...base,
        walletWrapKey: async () => {
          throw new Error('User rejected the request.');
        },
      })).rejects.toThrow(/User rejected/);
      expect(server.state().epoch).toBe('committed');

      // The first attempt stops after reopen, then a device writes the account format again.
      let reopened = false;
      const stopping = createStorageTransport(USER, async (method, path, options) => {
        if (path === '/v2/storage-epoch' && options.body?.transition === 'reopen') reopened = true;
        else if (reopened && method === 'PUT' && path === '/v2/chat') throw new Error('stop');
        return server.request(method, path, options);
      });
      await expect(rollbackAccountKeyMigration({ ...base, transport: stopping })).rejects.toThrow(/stop/);
      expect(server.state().epoch).toBe('migrating');
      expect(server.state().manifest.rollbackPending).toBe(true);
      expect(server.state().manifest.everCommitted).toBe(true);
      const latest = server.store.get(`chat:${chats[1].chatId}`)?.[0].document;
      const plain = decryptChatDocument(latest, keyring, chats[1].chatId);
      await transport.putChat(
        chats[1].chatId,
        encryptChatDocument({ ...plain, revision: latest.revision + 1, messages: [{ ...plain.messages[0], content: 'After reopen' }], userWrapKey: keyring }),
        latest.revision
      );
      expected.splice(1, 1, 'After reopen');
    } else {
      let writes = 0;
      const crashing = createStorageTransport(USER, async (method, path, options) => {
        if (path === '/v2/chat' && ++writes === 3) throw new Error('stop');
        return server.request(method, path, options);
      });
      await expect(migrateToAccountKey({ ...base, transport: crashing, setup, confirmation: formatRecoveryKey(setup.recoveryKey) })).rejects.toThrow();
    }
    const result = await rollbackAccountKeyMigration(base);
    expect(result.storageEpoch).toBe('legacy');
    expect(device.records.size).toBe(0);
    expect(device.pins.size).toBe(0);
    expect([...server.store.values()].every((versions) => versions.every((v) => v.format === 'legacy'))).toBe(true);
    expect(readAll(server, walletWrapKey)).toEqual(expected.sort());
    expect(server.actions.every(({ action, bindBody }) => !action.startsWith('storage_epoch_') || bindBody === true)).toBe(true);
  });

  it('retires after converting stray wallet-format chats, finishes an interrupted cleanup and keeps one recovery wrap', async () => {
    const server = fakeServer();
    const walletWrapKey = randomBytes(32);
    const { transport } = await seedLegacy(server, walletWrapKey);
    const stray = plainChat(9, 'Unindexed');
    await transport.putChat(stray.chatId, encryptChatDocument({ ...stray, userWrapKey: walletWrapKey }), 0);
    const deviceA = memoryDeviceStore();
    const deviceB = memoryDeviceStore();
    const setup = prepareAccountKeySetup();
    const recoveryText = formatRecoveryKey(setup.recoveryKey);
    const base = { userHash: USER, transport, walletWrapKey: async () => walletWrapKey, deviceStore: deviceA };
    await expect(retireWalletKey({ ...base, recoveryKey: recoveryText })).rejects.toThrow(/Finish the migration/);
    await migrateToAccountKey({ ...base, setup, confirmation: recoveryText });

    // Another device enrolls with the recovery key; nothing wallet-derived opens the account key.
    const committed = await transport.getState();
    await expect(unlockAccountKey({ userHash: USER, manifest: manifestOf(committed), deviceStore: deviceB })).rejects.toBeInstanceOf(AccountKeyLockedError);
    const enrolled = await unlockAccountKey({ userHash: USER, manifest: manifestOf(committed), deviceStore: deviceB, recoveryKey: parseRecoveryKey(recoveryText) });
    expect(deviceB.records.get(USER)?.accountKeyId).toBe(enrolled.accountKeyId);
    expect((await unlockAccountKey({ userHash: USER, manifest: manifestOf(committed), deviceStore: deviceB })).accountKeyId).toBe(enrolled.accountKeyId);

    await expect(retireWalletKey({ ...base, recoveryKey: formatRecoveryKey(randomBytes(32)) })).rejects.toThrow(/does not open/);
    server.interruptNextCleanup();
    const retired = await retireWalletKey({ ...base, recoveryKey: recoveryText });
    expect(retired.storageEpoch).toBe('retired');
    expect(retired.manifest?.cleanupPending).toBe(false);
    expect(retired.manifest?.wraps.map((wrap) => wrap.kind)).toEqual(['recovery']);
    // Nothing current was deleted: the stray chat was converted and listed first.
    expect([...server.store.values()].every((versions) => versions.every((v) => v.format === 'account'))).toBe(true);
    const keyring: ChatKeyring = { userHash: USER, account: enrolled, writeFormat: 'account' };
    expect(readAll(server, keyring)).toEqual(['Chat 1', 'Chat 2', 'Chat 3', 'Unindexed']);
    expect(historyIds(server, keyring)).toContain(stray.chatId);
    expect((await retireWalletKey({ ...base, recoveryKey: recoveryText })).storageEpoch).toBe('retired');

    await expect(rollbackAccountKeyMigration(base)).rejects.toThrow(/no longer be rolled back/);
    await expect(transport.putChat('chat-1-0000-0000', encryptChatDocument({ ...plainChat(1, 'Old client'), revision: 9, userWrapKey: walletWrapKey }), 2))
      .rejects.toEqual(upgradeRequired);

    const fresh = memoryDeviceStore();
    await expect(unlockAccountKey({ userHash: USER, manifest: manifestOf(retired), deviceStore: fresh })).rejects.toBeInstanceOf(AccountKeyLockedError);
    const warnings: string[] = [];
    const broken = {
      ...fresh,
      save: async () => {
        throw new Error('quota exceeded');
      },
    };
    const recovered = await unlockAccountKey({
      userHash: USER, manifest: manifestOf(retired), deviceStore: broken, recoveryKey: parseRecoveryKey(recoveryText),
      onWarning: (message) => warnings.push(message),
    });
    expect(warnings).toHaveLength(1);
    expect(readAll(server, { userHash: USER, account: recovered, writeFormat: 'account' })).toEqual(['Chat 1', 'Chat 2', 'Chat 3', 'Unindexed']);
    expect((await deviceB.load(USER))?.key).toEqual(recovered.key);
  });

  it('rolls back under a token: resumes only when confirmed, abandons on request, keeps the pin until done', async () => {
    const server = fakeServer();
    const walletWrapKey = randomBytes(32);
    const { transport, chats } = await seedLegacy(server, walletWrapKey);
    const device = memoryDeviceStore();
    const stored = new Map<string, RollbackTokenRecord>();
    const rollbackTokens: RollbackTokenStore = {
      load: async (userHash) => stored.get(userHash) ?? null,
      save: async (userHash, record) => void (record ? stored.set(userHash, record) : stored.delete(userHash)),
    };
    const setup = prepareAccountKeySetup();
    const base = { userHash: USER, transport, walletWrapKey: async () => walletWrapKey, deviceStore: device, rollbackTokens };
    await migrateToAccountKey({ ...base, setup, confirmation: formatRecoveryKey(setup.recoveryKey) });
    device.pins.set(USER, { accountKeyId: setup.account.accountKeyId, storageEpoch: 'committed' });

    // A wallet-format write over a converted chat needs the pending rollback's token.
    const legacyCopy = (revision: number) => encryptChatDocument({ ...chats[0], revision, userWrapKey: walletWrapKey });

    // The first attempt stops right after reopen.
    const stopping = createStorageTransport(USER, async (method, path, options) => {
      if (method === 'PUT') throw new Error('stop');
      return server.request(method, path, options);
    });
    await expect(rollbackAccountKeyMigration({ ...base, transport: stopping })).rejects.toThrow(/stop/);
    const first = stored.get(USER)!;
    expect(server.state().manifest).toMatchObject({ rollbackPending: true, rollbackTokenHash: first.tokenHash });
    expect(rollbackTokenHash(first.token)).toBe(first.tokenHash);
    expect(device.pins.get(USER)).toEqual({ accountKeyId: setup.account.accountKeyId, storageEpoch: 'committed' });
    const current = server.store.get(`chat:${chats[0].chatId}`)![0].document.revision;
    await expect(transport.putChat(chats[0].chatId, legacyCopy(current + 1), current)).rejects.toMatchObject({ status: 426 });
    await expect(transport.putChat(chats[0].chatId, legacyCopy(current + 1), current, 'f'.repeat(64))).rejects.toMatchObject({ status: 426 });

    // This device's pending rollback resumes only once the user confirms it.
    await expect(rollbackAccountKeyMigration(base)).rejects.toBeInstanceOf(RollbackResumeRequiredError);
    // Declining abandons it: the next rollback takes over under a fresh token.
    await cancelRollback(USER, rollbackTokens);
    expect(stored.has(USER)).toBe(false);
    await expect(rollbackAccountKeyMigration({ ...base, transport: stopping })).rejects.toThrow(/stop/);
    const second = stored.get(USER)!;
    expect(second.tokenHash).not.toBe(first.tokenHash);
    expect(server.state().manifest.rollbackTokenHash).toBe(second.tokenHash);

    const result = await rollbackAccountKeyMigration({ ...base, resumeConfirmed: true });
    expect(result.storageEpoch).toBe('legacy');
    expect(server.state().manifest).toBeNull();
    // Done: the device record, the pin's epoch and the token are gone.
    expect(device.records.size).toBe(0);
    expect(device.pins.size).toBe(0);
    expect(stored.size).toBe(0);
    expect(readAll(server, walletWrapKey)).toEqual(['Chat 1', 'Chat 2', 'Chat 3']);
  });

  it('finishes a rollback whose final response was lost, only with its own fresh token for the pinned key', async () => {
    const server = fakeServer();
    const walletWrapKey = randomBytes(32);
    const { transport } = await seedLegacy(server, walletWrapKey);
    const device = memoryDeviceStore();
    const stored = new Map<string, RollbackTokenRecord>();
    const rollbackTokens: RollbackTokenStore = {
      load: async (userHash) => stored.get(userHash) ?? null,
      save: async (userHash, record) => void (record ? stored.set(userHash, record) : stored.delete(userHash)),
    };
    const setup = prepareAccountKeySetup();
    const base = { userHash: USER, transport, walletWrapKey: async () => walletWrapKey, deviceStore: device, rollbackTokens };
    await migrateToAccountKey({ ...base, setup, confirmation: formatRecoveryKey(setup.recoveryKey) });
    const pin: EpochPin = { accountKeyId: setup.account.accountKeyId, storageEpoch: 'committed' };
    device.pins.set(USER, pin);

    // The server completes the rollback, but its response never arrives.
    const losing = createStorageTransport(USER, async (method, path, options) => {
      const response = await server.request(method, path, options);
      if (options.action === 'storage_epoch_rollback' && response.status === 200) throw new Error('connection lost');
      return response;
    });
    await expect(rollbackAccountKeyMigration({ ...base, transport: losing })).rejects.toThrow(/connection lost/);
    expect(server.state().manifest).toBeNull();
    expect(device.pins.get(USER)).toEqual(pin);
    expect(device.records.size).toBe(1);
    const token = stored.get(USER)!;

    // Without this device's own fresh token for the pinned key, legacy is not its rollback: only
    // the token goes.
    for (const other of [{ ...token, accountKeyId: 'e'.repeat(32) }, { ...token, createdAt: Date.now() - 25 * 60 * 60 * 1000 }]) {
      stored.set(USER, other);
      await expect(rollbackAccountKeyMigration(base)).resolves.toMatchObject({ storageEpoch: 'legacy' });
      expect(stored.size).toBe(0);
      expect(device.pins.get(USER)).toEqual(pin);
      expect(device.records.size).toBe(1);
    }
    // With it, repeating the rollback finishes this device's side: the pin and device record go.
    stored.set(USER, token);
    await expect(rollbackAccountKeyMigration(base)).resolves.toMatchObject({ storageEpoch: 'legacy' });
    expect(device.pins.size).toBe(0);
    expect(device.records.size).toBe(0);
    expect(stored.size).toBe(0);
    expect(readAll(server, walletWrapKey)).toEqual(['Chat 1', 'Chat 2', 'Chat 3']);
  });

  it('takes over a pending rollback whose token is older than 24 hours, and drops the token on commit', async () => {
    const server = fakeServer();
    const walletWrapKey = randomBytes(32);
    const { transport } = await seedLegacy(server, walletWrapKey);
    const stored = new Map<string, RollbackTokenRecord>();
    const rollbackTokens: RollbackTokenStore = {
      load: async (userHash) => stored.get(userHash) ?? null,
      save: async (userHash, record) => void (record ? stored.set(userHash, record) : stored.delete(userHash)),
    };
    const setup = prepareAccountKeySetup();
    const base = { userHash: USER, transport, walletWrapKey: async () => walletWrapKey, deviceStore: memoryDeviceStore(), rollbackTokens };
    await migrateToAccountKey({ ...base, setup, confirmation: formatRecoveryKey(setup.recoveryKey) });
    const stopping = createStorageTransport(USER, async (method, path, options) => {
      if (method === 'PUT') throw new Error('stop');
      return server.request(method, path, options);
    });
    await expect(rollbackAccountKeyMigration({ ...base, transport: stopping })).rejects.toThrow(/stop/);
    const old = stored.get(USER)!;
    stored.set(USER, { ...old, createdAt: Date.now() - 25 * 60 * 60 * 1000 });
    // No confirmation is asked for an expired token: the device takes over with a new one.
    await expect(rollbackAccountKeyMigration({ ...base, transport: stopping })).rejects.toThrow(/stop/);
    expect(stored.get(USER)!.tokenHash).not.toBe(old.tokenHash);
    expect(server.state().manifest.rollbackTokenHash).toBe(stored.get(USER)!.tokenHash);
    expect(server.state().manifest.rollbackStartedAt).toEqual(expect.any(Number));
    // Migrating again commits, and a commit ends the rollback: its token is deleted.
    const committed = await migrateToAccountKey(base);
    expect(committed.storageEpoch).toBe('committed');
    expect(committed.manifest).toMatchObject({ rollbackTokenHash: null, rollbackStartedAt: null });
    expect(stored.size).toBe(0);
  });

  it('waits out a 429 RATE_LIMITED as long as the server asks, resends, and a migration resumes by itself', async () => {
    const server = fakeServer();
    const walletWrapKey = randomBytes(32);
    await seedLegacy(server, walletWrapKey);
    const waits: number[] = [];
    const shown: number[] = [];
    const transport = createStorageTransport(USER, server.request, {
      sleep: async (ms) => void waits.push(ms),
      onRateLimited: (seconds) => void shown.push(seconds),
    });
    // retryAfter in the body, only the Retry-After header, neither, and more than the 11-minute window.
    server.rateLimitNext({ retryAfter: 7 }, { header: 3 }, {}, { retryAfter: 5000 });
    const before = server.actions.length;
    const setup = prepareAccountKeySetup();
    const committed = await migrateToAccountKey({
      userHash: USER, transport, walletWrapKey: async () => walletWrapKey, deviceStore: memoryDeviceStore(), setup,
      confirmation: formatRecoveryKey(setup.recoveryKey),
    });
    expect(committed.storageEpoch).toBe('committed');
    expect(shown).toEqual([7, 3, 1, 660]);
    expect(waits).toEqual([7000, 3000, 1000, 660000]);
    // The refused request went out again: four more requests than the migration itself needs.
    const plain = fakeServer();
    await seedLegacy(plain, walletWrapKey);
    const baseline = plain.actions.length;
    const plainSetup = prepareAccountKeySetup();
    await migrateToAccountKey({
      userHash: USER, transport: createStorageTransport(USER, plain.request), walletWrapKey: async () => walletWrapKey,
      deviceStore: memoryDeviceStore(), setup: plainSetup, confirmation: formatRecoveryKey(plainSetup.recoveryKey),
    });
    expect(server.actions.length - before).toBe(plain.actions.length - baseline + 4);
  });

  it('reads the indexed export in pages, history first, and starts again when it changes between pages', async () => {
    const server = fakeServer();
    const walletWrapKey = randomBytes(32);
    const { chats } = await seedLegacy(server, walletWrapKey);
    const transport = createStorageTransport(USER, server.request, { exportPageSize: 2 });
    const exports = () => server.actions.filter((entry) => entry.action === 'chat_export').length;

    const joined = await transport.exportIndexed();
    expect(exports()).toBe(2);
    expect(joined.chats.map((chat) => chat.chatId).sort()).toEqual(chats.map((chat) => chat.chatId).sort());
    expect(joined.history?.document).toBeDefined();
    expect(joined.missingChatIds).toEqual([]);
    expect(joined).not.toHaveProperty('nextCursor');

    // Changed between pages (409 EXPORT_CHANGED): the export starts again from the first page.
    server.changeExportBetweenPages(1);
    await expect(transport.exportIndexed()).resolves.toMatchObject({ chats: expect.arrayContaining([expect.objectContaining({ chatId: chats[2].chatId })]) });
    expect(exports()).toBe(2 + 2 + 2);
    // Up to three times.
    server.changeExportBetweenPages(3);
    await expect(transport.exportIndexed()).rejects.toMatchObject({ status: 409, code: 'EXPORT_CHANGED' });
    // A limit out of range is refused.
    await expect(createStorageTransport(USER, server.request, { exportPageSize: 501 }).exportIndexed()).rejects.toMatchObject({ status: 400 });

    // The migration reads its inventory in pages of one chat, and commits.
    const setup = prepareAccountKeySetup();
    const committed = await migrateToAccountKey({
      userHash: USER, transport: createStorageTransport(USER, server.request, { exportPageSize: 1 }),
      walletWrapKey: async () => walletWrapKey, deviceStore: memoryDeviceStore(), setup, confirmation: formatRecoveryKey(setup.recoveryKey),
    });
    expect(committed.storageEpoch).toBe('committed');
    expect(readAll(server, { userHash: USER, account: setup.account, writeFormat: 'account' })).toEqual(['Chat 1', 'Chat 2', 'Chat 3']);
  });

  it('ends a paged export within bounds: no repeated cursor, no empty page with a next one, capped pages and bytes', async () => {
    const page = (chatIds: string[], nextCursor: string | null, extra: Record<string, unknown> = {}) => ({
      status: 200,
      body: {
        format: INDEXED_EXPORT_FORMAT,
        history: null,
        chats: chatIds.map((chatId) => ({ chatId, cid: chatId, document: { chatId } })),
        missingChatIds: [],
        nextCursor,
        ...extra,
      },
    });
    const serving = (pages: ReturnType<typeof page>[]) => {
      const served: (string | undefined)[] = [];
      const transport = createStorageTransport(USER, async (_method, _path, { query }) => {
        served.push(query?.cursor);
        return pages.shift() ?? page([], null);
      }, { exportLimits: { maxPages: 3, maxBytes: 4096 } });
      return { transport, served };
    };
    const ended = /did not end where it should/;
    // A cursor seen before: refused, however the server phrases it.
    let server = serving([page(['a'], 'c1'), page(['b'], 'c2'), page(['c'], 'c1')]);
    await expect(server.transport.exportIndexed()).rejects.toThrow(ended);
    expect(server.served).toEqual([undefined, 'c1', 'c2']);
    // A page with nothing in it that still names a next one.
    server = serving([page(['a'], 'c1'), page([], 'c2')]);
    await expect(server.transport.exportIndexed()).rejects.toThrow(ended);
    // More pages than allowed.
    server = serving([page(['a'], 'c1'), page(['b'], 'c2'), page(['c'], 'c3'), page(['d'], null)]);
    await expect(server.transport.exportIndexed()).rejects.toThrow(ended);
    expect(server.served).toHaveLength(3);
    // More bytes than allowed.
    server = serving([page(['a'], 'c1', { padding: 'x'.repeat(3000) }), page(['b'], null, { padding: 'x'.repeat(3000) })]);
    await expect(server.transport.exportIndexed()).rejects.toThrow('The chat export is larger than this device accepts.');
    // Within bounds, the pages join.
    server = serving([page(['a'], 'c1'), page(['b'], 'c2'), page(['c'], null)]);
    await expect(server.transport.exportIndexed()).resolves.toMatchObject({ chats: [{ chatId: 'a' }, { chatId: 'b' }, { chatId: 'c' }] });
  });

  it('caps the rate-limit wait of an interactive request, and fails at once with the wait when longer', async () => {
    const waits: number[] = [];
    const answers = [
      { status: 429, body: { code: 'RATE_LIMITED', retryAfter: 4 } },
      { status: 200, body: { storageEpoch: 'legacy', manifest: null } },
      { status: 429, body: { code: 'RATE_LIMITED', retryAfter: 4 } },
      { status: 429, body: { code: 'RATE_LIMITED', retryAfter: 7 } },
      { status: 429, body: { code: 'RATE_LIMITED', retryAfter: 660 } },
    ];
    const transport = createStorageTransport(USER, async () => answers.shift()!, {
      maxRateLimitWaitMs: 10_000,
      sleep: async (ms) => void waits.push(ms),
    });
    // One short wait, then the request goes through.
    await expect(transport.getState()).resolves.toMatchObject({ storageEpoch: 'legacy' });
    expect(waits).toEqual([4000]);
    // Waits adding up past the cap: the request fails with the wait it was asked for.
    await expect(transport.getState()).rejects.toMatchObject({ status: 429, code: 'RATE_LIMITED', details: { retryAfter: 7 } });
    expect(waits).toEqual([4000, 4000]);
    // A wait longer than the cap is never waited.
    await expect(transport.getState()).rejects.toMatchObject({ status: 429, details: { retryAfter: 660 } });
    expect(waits).toEqual([4000, 4000]);
  });

  it('copies and compares pre-V2 plaintext chats at retirement, and only then deletes them', async () => {
    const server = fakeServer();
    const walletWrapKey = randomBytes(32);
    const { transport } = await seedLegacy(server, walletWrapKey);
    const setup = prepareAccountKeySetup();
    const base = { userHash: USER, transport, walletWrapKey: async () => walletWrapKey, deviceStore: memoryDeviceStore() };
    await migrateToAccountKey({ ...base, setup, confirmation: formatRecoveryKey(setup.recoveryKey) });
    const original = (content: string) => ({ messages: [{ id: 'old-1', role: 'user', content, createdAt: 1766000000000 }] });
    server.plaintext.set('pre-v2-chat', original('Never copied'));
    server.plaintext.set('unlisted-chat', { ...original('Not even listed'), unlisted: true });
    const walletKey = jest.fn(async () => walletWrapKey);
    const retired = await retireWalletKey({ ...base, walletWrapKey: walletKey, recoveryKey: formatRecoveryKey(setup.recoveryKey) });
    expect(retired).toMatchObject({ storageEpoch: 'retired', manifest: { cleanupPending: false } });
    expect(server.plaintext.size).toBe(0);
    expect(server.actions).toContainEqual({ action: 'chats_delete_v2', bindBody: true });
    const account = await base.deviceStore.load(USER);
    const keyring: ChatKeyring = { userHash: USER, account, writeFormat: 'account' };
    for (const [chatId, content] of [['pre-v2-chat', 'Never copied'], ['unlisted-chat', 'Not even listed']]) {
      const copy = (await transport.getChat(chatId)) as EncryptedChatDocumentV2;
      expect(decryptChatDocument(copy, keyring, chatId).messages.map((message) => message.content)).toEqual([content]);
    }
    // Only plaintext was left: nothing to convert, so no wallet signature was needed.
    expect(walletKey).not.toHaveBeenCalled();
  });

  it('never finishes a rollback, or unpins, on a withheld manifest: it re-reads with verifyLegacy first', async () => {
    const server = fakeServer();
    const walletWrapKey = randomBytes(32);
    await seedLegacy(server, walletWrapKey);
    const device = memoryDeviceStore();
    const stored = new Map<string, RollbackTokenRecord>();
    const rollbackTokens: RollbackTokenStore = {
      load: async (userHash) => stored.get(userHash) ?? null,
      save: async (userHash, record) => void (record ? stored.set(userHash, record) : stored.delete(userHash)),
    };
    const reads: (Record<string, string> | undefined)[] = [];
    const watched = createStorageTransport(USER, async (method, path, options) => {
      if (path === '/v2/account-keys' && method === 'GET') reads.push(options.query);
      return server.request(method, path, options);
    });
    const setup = prepareAccountKeySetup();
    const base = { userHash: USER, transport: watched, walletWrapKey: async () => walletWrapKey, deviceStore: device, rollbackTokens };
    await migrateToAccountKey({ ...base, setup, confirmation: formatRecoveryKey(setup.recoveryKey) });
    const pin: EpochPin = { accountKeyId: setup.account.accountKeyId, storageEpoch: 'committed' };
    device.pins.set(USER, pin);
    // This device's rollback stops after its reopen.
    const stopping = createStorageTransport(USER, async (method, path, options) => {
      if (method === 'PUT') throw new Error('stop');
      return server.request(method, path, options);
    });
    await expect(rollbackAccountKeyMigration({ ...base, transport: stopping })).rejects.toThrow(/stop/);

    // Storage now withholds the manifest. Legacy plus this device's fresh token looks like its
    // completed rollback, but the verifying read refuses (503) while account-format data is stored.
    server.withholdManifest(true);
    reads.length = 0;
    await expect(rollbackAccountKeyMigration(base)).rejects.toMatchObject({ status: 503, code: 'STORAGE_UNAVAILABLE' });
    expect(reads).toEqual([{ userId: USER }, { userId: USER, verifyLegacy: '1' }]);
    expect(device.pins.get(USER)).toEqual(pin);
    expect(device.records.size).toBe(1);
    expect(stored.size).toBe(1);

    // Storage is honest again: the confirmed resume finishes the rollback, and only then unpins.
    server.withholdManifest(false);
    await expect(rollbackAccountKeyMigration({ ...base, resumeConfirmed: true })).resolves.toMatchObject({ storageEpoch: 'legacy' });
    expect(device.pins.size).toBe(0);
    expect(device.records.size).toBe(0);
    expect(readAll(server, walletWrapKey)).toEqual(['Chat 1', 'Chat 2', 'Chat 3']);
  });

  it('records when a rollback started; the server honours its token for 24 hours, and the device keeps its own expiry', async () => {
    const server = fakeServer();
    let now = Date.now();
    server.setClock(() => now);
    const walletWrapKey = randomBytes(32);
    const { transport, chats } = await seedLegacy(server, walletWrapKey);
    const stored = new Map<string, RollbackTokenRecord>();
    const rollbackTokens: RollbackTokenStore = {
      load: async (userHash) => stored.get(userHash) ?? null,
      save: async (userHash, record) => void (record ? stored.set(userHash, record) : stored.delete(userHash)),
    };
    const setup = prepareAccountKeySetup();
    const base = { userHash: USER, transport, walletWrapKey: async () => walletWrapKey, deviceStore: memoryDeviceStore(), rollbackTokens };
    await migrateToAccountKey({ ...base, setup, confirmation: formatRecoveryKey(setup.recoveryKey) });
    const stopping = createStorageTransport(USER, async (method, path, options) => {
      if (method === 'PUT') throw new Error('stop');
      return server.request(method, path, options);
    });
    await expect(rollbackAccountKeyMigration({ ...base, transport: stopping })).rejects.toThrow(/stop/);
    const first = stored.get(USER)!;
    expect(server.state().manifest).toMatchObject({ rollbackPending: true, rollbackStartedAt: now });

    // A day after the reopen the server refuses the token, even from the device that holds it.
    const current = server.store.get(`chat:${chats[0].chatId}`)![0].document.revision;
    const legacyCopy = encryptChatDocument({ ...chats[0], revision: current + 1, userWrapKey: walletWrapKey });
    now += 24 * 60 * 60 * 1000;
    await expect(transport.putChat(chats[0].chatId, legacyCopy, current, first.token)).rejects.toMatchObject({ status: 426 });
    // The device's own expiry is kept as well: its token, as old as the reopen, is no longer its
    // own, so it takes over under a fresh token and a new start, without asking to resume.
    stored.set(USER, { ...first, createdAt: first.createdAt - 24 * 60 * 60 * 1000 });
    await expect(rollbackAccountKeyMigration(base)).resolves.toMatchObject({ storageEpoch: 'legacy' });
    expect(server.actions.filter((entry) => entry.action === 'storage_epoch_reopen')).toHaveLength(2);
    expect(readAll(server, walletWrapKey)).toEqual(['Chat 1', 'Chat 2', 'Chat 3']);
  });

  it('works on its own copies of the keys, so a panel that wipes them mid-run changes nothing', async () => {
    const server = fakeServer();
    const walletWrapKey = randomBytes(32);
    await seedLegacy(server, walletWrapKey);
    const setup = prepareAccountKeySetup();
    const recoveryText = formatRecoveryKey(setup.recoveryKey);
    const device = memoryDeviceStore();
    let writes = 0;
    const closing = createStorageTransport(USER, async (method, path, options) => {
      // The drawer closes after the first converted chat, and the panel zeroes its arrays.
      if (method === 'PUT' && path === '/v2/chat' && ++writes === 2) {
        setup.account.key.fill(0);
        setup.recoveryKey.fill(0);
      }
      return server.request(method, path, options);
    });
    const committed = await migrateToAccountKey({
      userHash: USER, transport: closing, walletWrapKey: async () => walletWrapKey, deviceStore: device, setup, confirmation: recoveryText,
    });
    expect(setup.account.key.every((byte) => byte === 0)).toBe(true);
    const account = unwrapAccountKey(USER, manifestOf(committed), parseRecoveryKey(recoveryText));
    const keyring: ChatKeyring = { userHash: USER, account, writeFormat: 'account' };
    expect(readAll(server, keyring)).toEqual(['Chat 1', 'Chat 2', 'Chat 3']);
    expect(historyIds(server, keyring)).toHaveLength(3);
    expect((await device.load(USER))?.key).toEqual(account.key);
  });

  it('retires only when the chat list and every chat open with the account key', async () => {
    const server = fakeServer();
    const walletWrapKey = randomBytes(32);
    const { transport, chats } = await seedLegacy(server, walletWrapKey);
    const setup = prepareAccountKeySetup();
    const recoveryKey = formatRecoveryKey(setup.recoveryKey);
    const base = { userHash: USER, transport, walletWrapKey: async () => walletWrapKey };
    await migrateToAccountKey({ ...base, setup, confirmation: recoveryKey });
    const wrongKey: ChatKeyring = { userHash: USER, account: { ...setup.account, key: randomBytes(32) }, writeFormat: 'account' };
    for (const key of [`chat:${chats[1].chatId}`, 'history']) {
      const versions = server.store.get(key) ?? [];
      const [current, ...older] = versions;
      const { revision } = current.document;
      const document = key === 'history'
        ? encryptChatHistoryDocument({ ...vectorHistory, revision, userWrapKey: wrongKey })
        : encryptChatDocument({ ...chats[1], revision, userWrapKey: wrongKey });
      server.store.set(key, [{ format: 'account', document }, ...older]);
      await expect(retireWalletKey({ ...base, recoveryKey })).rejects.toThrow('were kept');
      expect(server.state().epoch).toBe('committed');
      expect(server.store.get(key)?.some((version) => version.format === 'legacy')).toBe(true);
      server.store.set(key, versions);
    }
    await expect(retireWalletKey({ ...base, recoveryKey })).resolves.toMatchObject({ storageEpoch: 'retired' });

    // After "delete all chats" there is no history to check, and retirement still works.
    const empty = fakeServer();
    const emptied = { ...base, transport: (await seedLegacy(empty, walletWrapKey)).transport };
    const other = prepareAccountKeySetup();
    const otherKey = formatRecoveryKey(other.recoveryKey);
    await migrateToAccountKey({ ...emptied, setup: other, confirmation: otherKey });
    empty.store.clear();
    await expect(retireWalletKey({ ...emptied, recoveryKey: otherKey })).resolves.toMatchObject({ storageEpoch: 'retired' });
  });

  it('keeps the device key and every original when an older chat cannot be read', async () => {
    const server = fakeServer();
    const walletWrapKey = randomBytes(32);
    const { transport } = await seedLegacy(server, walletWrapKey);
    const setup = prepareAccountKeySetup();
    const recoveryKey = formatRecoveryKey(setup.recoveryKey);
    const base = { userHash: USER, transport, walletWrapKey: async () => walletWrapKey };
    await migrateToAccountKey({ ...base, setup, confirmation: recoveryKey });
    server.plaintext.set('damaged-chat', { messages: [{ id: 'old-1', role: 'user', content: null, createdAt: 1766000000000 }] });
    await expect(retireWalletKey({ ...base, recoveryKey })).rejects.toThrow(/“Plain damaged-chat”.*could not be read.*Nothing was deleted/);
    expect(server.state().epoch).toBe('committed');
    expect(server.plaintext.size).toBe(1);
  });

  it('does not finish a rollback when the second read shows the account key again', async () => {
    const accountKeyId = 'b'.repeat(32);
    const token = 'c'.repeat(64);
    const device = memoryDeviceStore();
    device.records.set(USER, { key: randomBytes(32), keyEpoch: 1, accountKeyId });
    device.pins.set(USER, { accountKeyId, storageEpoch: 'committed' });
    const record: RollbackTokenRecord = { token, tokenHash: rollbackTokenHash(token), accountKeyId, createdAt: Date.now() - 60_000 };
    const save = jest.fn(async () => {});
    // Storage hides the manifest from the first read only. The account is still committed.
    const manifest = { version: 1, revision: 4, storageEpoch: 'committed', keyEpoch: 1, accountKeyId, wraps: [] };
    const transport = createStorageTransport(USER, async (_method, _path, { query }) => ({
      status: 200,
      body: query?.verifyLegacy ? { storageEpoch: 'committed', manifest } : { storageEpoch: 'legacy', manifest: null },
    }));
    await expect(rollbackAccountKeyMigration({
      userHash: USER, transport, walletWrapKey: async () => randomBytes(32), deviceStore: device, rollbackTokens: { load: async () => record, save },
    })).rejects.toBeInstanceOf(StorageRegressedError);
    expect(device.pins.get(USER)?.storageEpoch).toBe('committed');
    expect(device.records.size).toBe(1);
    expect(save).not.toHaveBeenCalled();
  });

  it('makes a new recovery key on a device that still holds the account key', async () => {
    const server = fakeServer();
    const walletWrapKey = randomBytes(32);
    const { transport } = await seedLegacy(server, walletWrapKey);
    const setup = prepareAccountKeySetup();
    const oldKey = setup.recoveryKey.slice();
    const device = memoryDeviceStore();
    const base = { userHash: USER, transport, deviceStore: device };
    const recoveryKey = randomBytes(32);
    const replacement = { ...base, recoveryKey, confirmation: formatRecoveryKey(recoveryKey) };
    await expect(replaceRecoveryKey(replacement)).rejects.toThrow('Finish the migration');
    const committed = await migrateToAccountKey({
      ...base, walletWrapKey: async () => walletWrapKey, setup, confirmation: formatRecoveryKey(setup.recoveryKey),
    });
    await expect(replaceRecoveryKey({ ...replacement, confirmation: '00'.repeat(32) })).rejects.toThrow('does not match');
    await expect(replaceRecoveryKey({ ...replacement, deviceStore: memoryDeviceStore() })).rejects.toBeInstanceOf(AccountKeyLockedError);
    // A device key that does not open the chats must never replace the wrap of the one that does.
    const wrong = memoryDeviceStore();
    await wrong.save(USER, { ...setup.account, key: randomBytes(32) });
    await expect(replaceRecoveryKey({ ...replacement, deviceStore: wrong })).rejects.toThrow();
    expect(server.state().manifest.revision).toBe(committed.manifest?.revision);

    const updated = await replaceRecoveryKey(replacement);
    expect(updated.storageEpoch).toBe('committed');
    expect(() => unwrapAccountKey(USER, manifestOf(updated), oldKey)).toThrow('does not open');
    const account = unwrapAccountKey(USER, manifestOf(updated), recoveryKey);
    expect(readAll(server, { userHash: USER, account, writeFormat: 'account' })).toEqual(['Chat 1', 'Chat 2', 'Chat 3']);
  });

  it('refuses a manifest with a wallet wrap or more than one wrap', async () => {
    const server = fakeServer();
    const transport = createStorageTransport(USER, server.request);
    const account: AccountKeyMaterial = { key: randomBytes(32), keyEpoch: 1, accountKeyId: 'a'.repeat(32) };
    const recovery = wrapAccountKey(USER, account, randomBytes(32));
    const draft = (wraps: AccountKeyWrap[]) => ({ version: 1 as const, keyEpoch: 1, accountKeyId: account.accountKeyId, wraps });
    await expect(transport.putManifest(0, draft([{ ...recovery, kind: 'wallet' } as unknown as AccountKeyWrap]))).rejects.toBeInstanceOf(StorageApiError);
    await expect(transport.putManifest(0, draft([recovery, recovery]))).rejects.toMatchObject({ status: 400 });
    await expect(transport.putManifest(0, draft([recovery]))).resolves.toMatchObject({ storageEpoch: 'migrating' });
  });
});

describe('SecureStore device copy', () => {
  const { deviceKeyStore } = jest.requireActual('@/lib/chat/deviceKeyStore.native') as typeof import('@/lib/chat/deviceKeyStore.native');
  const secureItems = (jest.requireMock('expo-secure-store') as { items: Map<string, string> }).items;

  it('stores the account key with its identifiers per account and clears it', async () => {
    const account: AccountKeyMaterial = { key: randomBytes(32), keyEpoch: 1, accountKeyId: 'c'.repeat(32) };
    await deviceKeyStore.save('A'.repeat(64), account);
    expect(await deviceKeyStore.load('a'.repeat(64))).toEqual(account);
    expect(await deviceKeyStore.load('b'.repeat(64))).toBeNull();
    await deviceKeyStore.clear('a'.repeat(64));
    expect(await deviceKeyStore.load('a'.repeat(64))).toBeNull();
    await expect(deviceKeyStore.save('not-a-hash', account)).rejects.toThrow(/Invalid account/);
  });

  it('keeps the epoch pin next to the device record and fails closed on an unreadable one', async () => {
    const pin: EpochPin = { accountKeyId: 'd'.repeat(32), storageEpoch: 'committed' };
    await deviceKeyStore.savePin('d'.repeat(64), pin);
    expect(await deviceKeyStore.loadPin('d'.repeat(64))).toEqual(pin);
    expect(JSON.parse(secureItems.get(`pryv.account-keys.v1/epochPin.${'d'.repeat(64)}`) ?? 'null')).toEqual({ v: 1, ...pin });
    await deviceKeyStore.savePin('d'.repeat(64), null);
    expect(await deviceKeyStore.loadPin('d'.repeat(64))).toBeNull();
    expect(secureItems.has(`pryv.account-keys.v1/epochPin.${'d'.repeat(64)}`)).toBe(false);

    // A record written before this process started, then corrupted: never read as "no pin".
    secureItems.set(`pryv.account-keys.v1/epochPin.${'e'.repeat(64)}`, '{"v":1,"accountKeyId":"x","storageEpoch":"committed"}');
    await expect(deviceKeyStore.loadPin('e'.repeat(64))).rejects.toThrow(/unreadable/);
  });
});
