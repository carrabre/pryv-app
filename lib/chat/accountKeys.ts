import { equalBytes } from '@noble/ciphers/utils';
import { sha256 } from '@noble/hashes/sha2';
import { bytesToHex, hexToBytes, randomBytes, utf8ToBytes } from '@noble/hashes/utils';
import {
  accountKeyWrapAad,
  createHistoryTitleFromMessages,
  decryptBytes,
  decryptChatDocument,
  decryptChatHistoryDocument,
  encryptBytes,
  encryptChatDocument,
  encryptChatHistoryDocument,
  isAccountFormatDocument,
  storedRevision,
  type AccountKeyMaterial,
  type ChatKeyring,
  type EncryptedChatDocumentV2,
  type EncryptedChatHistoryDocumentV2,
  type PlainChatHistoryDocumentV2,
  type RandomSource,
} from './encryptedV2';
import { createPlaintextUpgradeMemory, upgradePlaintextChats } from './plaintextUpgrade';

// Port of pryv-chat-ui lib/chat/account-keys.ts. Spec of record: docs/ACCOUNT_KEYS.md in
// pryv-chat-ui. No React Native or network dependencies, so the runner is testable against fakes.

export const ACCOUNT_KEY_EPOCH = 1;
const MAX_ROUNDS = 5;
export const INDEXED_EXPORT_FORMAT = 'pryv.indexed_encrypted_chat_export.v1';

export type StorageEpoch = 'legacy' | 'migrating' | 'committed' | 'retired';
// The account key is wrapped by the recovery key only, never by a wallet-derived key.
export type AccountKeyWrap = {
  kind: 'recovery';
  wrapId: string;
  algorithm: 'xchacha20poly1305';
  nonce: string;
  wrappedKey: string;
  aad: string;
};
export type AccountKeyManifest = {
  version: 1;
  revision: number;
  storageEpoch: Exclude<StorageEpoch, 'legacy'>;
  keyEpoch: number;
  accountKeyId: string;
  wraps: AccountKeyWrap[];
  everCommitted?: boolean;
  rollbackPending?: boolean;
  cleanupPending?: boolean;
  // Set by reopen: the hash of the token that wallet-format writes over account-format versions
  // must carry during this rollback.
  rollbackTokenHash?: string | null;
  // Set by reopen: the server honours the rollback token for 24 hours after it.
  rollbackStartedAt?: number | null;
  createdAt?: number;
  updatedAt?: number;
  committedAt?: number | null;
  retiredAt?: number | null;
};
export type ManifestDraft = Pick<AccountKeyManifest, 'version' | 'keyEpoch' | 'accountKeyId' | 'wraps'>;
export type AccountKeysState = { storageEpoch: StorageEpoch; manifest: AccountKeyManifest | null };
export type CommitInventory = { historyRevision: number; chats: { chatId: string; revision: number }[] };
export type IndexedChatExport = {
  format: string;
  missingChatIds?: string[];
  history?: { cid?: string; document: EncryptedChatHistoryDocumentV2 } | null;
  chats: { chatId: string; cid?: string; document: EncryptedChatDocumentV2 }[];
};
/** The highest epoch this device has seen for an account key: committed or retired only. */
export type EpochPin = { accountKeyId: string; storageEpoch: 'committed' | 'retired' };
export type DeviceKeyStore = {
  load(userHash: string): Promise<AccountKeyMaterial | null>;
  save(userHash: string, account: AccountKeyMaterial): Promise<void>;
  clear(userHash: string): Promise<void>;
  loadPin?(userHash: string): Promise<EpochPin | null>;
  savePin?(userHash: string, pin: EpochPin | null): Promise<void>;
};

export class StorageApiError extends Error {
  readonly status: number;
  readonly code: string | null;
  readonly details: Record<string, unknown>;
  constructor(message: string, status: number, code: string | null, details: Record<string, unknown> = {}) {
    super(message);
    this.name = 'StorageApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export class AccountKeyLockedError extends Error {
  constructor() {
    super('Enter your recovery key to unlock your chats on this device.');
    this.name = 'AccountKeyLockedError';
  }
}

export class StorageRegressedError extends Error {
  constructor() {
    super('Chat storage reports an older state than this device has already seen. Nothing was saved. Contact support if this persists.');
    this.name = 'StorageRegressedError';
  }
}

export function generateAccountKey(random: RandomSource = randomBytes): AccountKeyMaterial {
  return { key: random(32), keyEpoch: ACCOUNT_KEY_EPOCH, accountKeyId: bytesToHex(random(16)) };
}

export function formatRecoveryKey(recoveryKey: Uint8Array) {
  return bytesToHex(recoveryKey);
}

export function parseRecoveryKey(text: string) {
  const hex = String(text || '').replace(/[\s-]/g, '').toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(hex)) throw new Error('Expected a 64-digit hex recovery key.');
  return hexToBytes(hex);
}

export function wrapAccountKey(
  userHash: string,
  account: AccountKeyMaterial,
  recoveryKey: Uint8Array,
  random: RandomSource = randomBytes
): AccountKeyWrap {
  const wrapId = bytesToHex(random(16));
  const aad = accountKeyWrapAad(userHash, account.keyEpoch, account.accountKeyId, 'recovery', wrapId);
  const envelope = encryptBytes(account.key, recoveryKey, aad, random(24));
  return { kind: 'recovery', wrapId, algorithm: envelope.algorithm, nonce: envelope.nonce, wrappedKey: envelope.ciphertext, aad: envelope.aad };
}

export function unwrapAccountKey(
  userHash: string,
  manifest: Pick<AccountKeyManifest, 'keyEpoch' | 'accountKeyId' | 'wraps'>,
  recoveryKey: Uint8Array
): AccountKeyMaterial {
  const wrap = manifest.wraps.find((candidate) => candidate.kind === 'recovery');
  if (!wrap) throw new Error('No recovery wrap for this account key.');
  const aad = accountKeyWrapAad(userHash, manifest.keyEpoch, manifest.accountKeyId, 'recovery', wrap.wrapId);
  let key: Uint8Array;
  try {
    key = decryptBytes(wrap, recoveryKey, aad);
  } catch {
    throw new Error('That recovery key does not open this account.');
  }
  if (key.length !== 32) throw new Error('Invalid account key.');
  return { key, keyEpoch: manifest.keyEpoch, accountKeyId: manifest.accountKeyId };
}

const DEVICE_SAVE_WARNING = 'This device could not store your account key. You will need your recovery key here again.';

/**
 * Memory is the caller's job. Then the device record, then the recovery key, which also
 * stores a device record (enrollment). A failed save keeps the key in memory and warns.
 */
export async function unlockAccountKey(options: {
  userHash: string;
  manifest: AccountKeyManifest;
  deviceStore?: DeviceKeyStore | null;
  recoveryKey?: Uint8Array | null;
  onWarning?: (message: string) => void;
}): Promise<AccountKeyMaterial> {
  const { userHash, manifest, deviceStore } = options;
  const stored = await deviceStore?.load(userHash).catch(() => null);
  if (stored?.accountKeyId === manifest.accountKeyId && stored.keyEpoch === manifest.keyEpoch) {
    return stored;
  }
  if (!options.recoveryKey) throw new AccountKeyLockedError();
  const account = unwrapAccountKey(userHash, manifest, options.recoveryKey);
  try {
    await deviceStore?.save(userHash, account);
  } catch {
    options.onWarning?.(DEVICE_SAVE_WARNING);
  }
  return account;
}

const EPOCH_RANK: Record<StorageEpoch, number> = { legacy: 0, migrating: 1, committed: 2, retired: 3 };

/** Pins only rise from committed to retired, for one key: two pins for different keys are refused. */
export function higherPin(a: EpochPin | null, b: EpochPin | null) {
  if (!a || !b) return a ?? b;
  if (a.accountKeyId !== b.accountKeyId) throw new StorageRegressedError();
  return a.storageEpoch === 'retired' ? a : b;
}

/**
 * Once a device has seen committed or retired for an account key, it never accepts a lower
 * state or a missing manifest, so storage cannot steer it back to wallet-format writes. A
 * rollback this device runs keeps the pin until it completes. Returns the pin to keep.
 */
export function checkStorageState(state: AccountKeysState, pin: EpochPin | null): EpochPin | null {
  const { manifest, storageEpoch } = state;
  if (pin && (!manifest || manifest.accountKeyId !== pin.accountKeyId || EPOCH_RANK[storageEpoch] < EPOCH_RANK[pin.storageEpoch])) {
    throw new StorageRegressedError();
  }
  if (manifest && (storageEpoch === 'committed' || storageEpoch === 'retired')) {
    return { accountKeyId: manifest.accountKeyId, storageEpoch };
  }
  return pin;
}

/**
 * Which keys a device holds and which format it writes. While migrating, a device holding the
 * account key writes the account format (the server refuses wallet-format writes over it), and
 * a rollback in progress turns writes back to the wallet format.
 */
export function chatKeyringFor(
  userHash: string,
  storageEpoch: StorageEpoch,
  walletWrapKey: Uint8Array | null,
  account: AccountKeyMaterial | null,
  rollbackPending = false
): ChatKeyring {
  const beforeCommit = storageEpoch === 'legacy' || storageEpoch === 'migrating';
  const writesAccount = !beforeCommit || (storageEpoch === 'migrating' && !rollbackPending && Boolean(account));
  return { userHash, walletWrapKey: beforeCommit ? walletWrapKey : null, account, writeFormat: writesAccount ? 'account' : 'legacy' };
}

/**
 * Body-bound wallet auth (docs/ACCOUNT_KEYS.md section 9): account_keys_write, storage_epoch_*,
 * chat_delete_v2, chats_delete_v2, chat_write, chat_history_write, chat_mode_activate, chat_branch,
 * chat_history_pin and chat_history_unpin append the SHA-256 of the exact body bytes, and the
 * caller sends exactly those bytes, with the auth in headers.
 */
export function bindAuthMessageToBody(authMessage: string, body: string) {
  return `${authMessage} | body=${bytesToHex(sha256(utf8ToBytes(body)))}`;
}

// retryAfter: the Retry-After header of a 429, for a body without retryAfter.
export type StorageRequest = (
  method: 'GET' | 'PUT' | 'POST' | 'DELETE',
  path: string,
  options: { action: string; query?: Record<string, string>; body?: Record<string, unknown>; bindBody?: boolean }
) => Promise<{ status: number; body: any; retryAfter?: number }>;

export type StorageTransport = ReturnType<typeof createStorageTransport>;
export type StorageTransition = 'commit' | 'reopen' | 'rollback' | 'retire';

export const EXPORT_PAGE_SIZE = 200;
// A paged export ends within these bounds whatever its cursors say, so a proxy cannot keep the
// client signing requests and buffering pages: no cursor twice, no page without an item, at most
// EXPORT_MAX_PAGES pages and EXPORT_MAX_BYTES in all.
export const EXPORT_MAX_PAGES = 250;
export const EXPORT_MAX_BYTES = 512 * 1024 * 1024;
const MAX_RATE_LIMIT_WAITS = 100;

type ExportPage = { chats?: readonly unknown[]; missingChatIds?: string[]; nextCursor?: unknown };

/** Joins every page of a paged export (docs/ACCOUNT_KEYS.md section 9) within the bounds above. */
export async function readExportPages<P extends ExportPage>(
  fetchPage: (cursor: string | null) => Promise<P | null>,
  limits = { maxPages: EXPORT_MAX_PAGES, maxBytes: EXPORT_MAX_BYTES }
) {
  const seen = new Set<string>();
  const chats: NonNullable<P['chats']>[number][] = [];
  const missingChatIds: string[] = [];
  let first: P | null = null;
  let bytes = 0;
  for (let cursor: string | null = null, pages = 1; ; pages += 1) {
    const page = await fetchPage(cursor);
    bytes += JSON.stringify(page ?? null).length;
    if (bytes > limits.maxBytes) throw new Error('The chat export is larger than this device accepts.');
    first ??= page;
    chats.push(...(page?.chats ?? []));
    missingChatIds.push(...(page?.missingChatIds ?? []));
    const next = typeof page?.nextCursor === 'string' && page.nextCursor ? page.nextCursor : null;
    if (!next) return { first, chats, missingChatIds };
    const empty = !page?.chats?.length && !page?.missingChatIds?.length;
    if (seen.has(next) || empty || pages >= limits.maxPages) {
      throw new Error('The chat export did not end where it should. Nothing was changed.');
    }
    seen.add(next);
    cursor = next;
  }
}

export type StorageTransportOptions = {
  /** Called before waiting out a 429 RATE_LIMITED, with the seconds the server asked for. */
  onRateLimited?: (seconds: number) => void;
  sleep?: (ms: number) => Promise<void>;
  exportPageSize?: number;
  exportLimits?: { maxPages: number; maxBytes: number };
  /**
   * The longest this transport may spend waiting out 429s for one request; a longer wait fails it
   * at once. Unset (the migration runner) waits as long as the server asks.
   */
  maxRateLimitWaitMs?: number;
  /** The least time between two requests, for background work that shares the wallet's rate limit. */
  minIntervalMs?: number;
};

/** Requests in the TEE's /v2 shape. The caller adds the base URL and wallet auth. */
export function createStorageTransport(userHash: string, request: StorageRequest, options: StorageTransportOptions = {}) {
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((done) => setTimeout(done, ms)));
  let nextRequestAt = 0;
  async function call(method: 'GET' | 'PUT' | 'POST' | 'DELETE', path: string, action: string, payload?: Record<string, unknown>, bindBody = false) {
    let response: { status: number; body: any; retryAfter?: number };
    let seconds = 0;
    let waitedMs = 0;
    for (let waits = 0; ; waits += 1) {
      const pause = nextRequestAt - Date.now();
      if (pause > 0) await sleep(pause);
      nextRequestAt = Date.now() + (options.minIntervalMs ?? 0);
      response = await request(method, path, {
        action,
        bindBody,
        ...(method === 'GET'
          ? { query: { userId: userHash, ...(payload as Record<string, string>) } }
          : { body: { userId: userHash, ...payload } }),
      });
      if (response.status !== 429) break;
      // Wallet-auth admission (docs/ACCOUNT_KEYS.md section 9): wait as long as the server asks,
      // then send the same request again with a fresh signature. Long migrations resume by
      // themselves; interactive callers cap the wait and otherwise fail at once.
      seconds = Math.min(Math.max(Math.ceil(Number(response.body?.retryAfter ?? response.retryAfter)) || 1, 1), 660);
      if (waits >= MAX_RATE_LIMIT_WAITS || waitedMs + seconds * 1000 > (options.maxRateLimitWaitMs ?? Number.POSITIVE_INFINITY)) break;
      options.onRateLimited?.(seconds);
      await sleep(seconds * 1000);
      waitedMs += seconds * 1000;
    }
    if (response.status >= 200 && response.status < 300) return response.body;
    const { error, code, ...details } = {
      ...((response.body ?? {}) as Record<string, unknown>),
      ...(response.status === 429 ? { retryAfter: seconds } : {}),
    } as Record<string, unknown>;
    throw new StorageApiError(
      typeof error === 'string' ? error : `Encrypted storage request failed (${response.status})`,
      response.status,
      typeof code === 'string' ? code : null,
      details
    );
  }
  const notFound = (error: unknown) => error instanceof StorageApiError && error.status === 404;

  return {
    /** verifyLegacy: refuse (503) a "legacy" answer while account-format versions are stored. */
    async getState(verifyLegacy = false): Promise<AccountKeysState> {
      try {
        return await call('GET', '/v2/account-keys', 'account_keys_read', verifyLegacy ? { verifyLegacy: '1' } : undefined);
      } catch (error) {
        // TEEs that predate account keys answer 404: every account is legacy there.
        if (notFound(error)) return { storageEpoch: 'legacy', manifest: null };
        throw error;
      }
    },
    putManifest(expectedRevision: number, manifest: ManifestDraft): Promise<AccountKeysState> {
      return call('PUT', '/v2/account-keys', 'account_keys_write', { expectedRevision, manifest }, true);
    },
    transition(
      transition: StorageTransition,
      expectedRevision: number,
      inventory?: CommitInventory,
      rollbackTokenHash?: string
    ): Promise<AccountKeysState> {
      // One signed action per transition, bound to this exact body. Reopen carries the hash of the
      // rollback token that later wallet-format writes must present.
      return call(
        'POST',
        '/v2/storage-epoch',
        `storage_epoch_${transition}`,
        { transition, expectedRevision, inventory, ...(rollbackTokenHash ? { rollbackTokenHash } : {}) },
        true
      );
    },
    /**
     * Every page of the indexed export, joined (docs/ACCOUNT_KEYS.md section 9): complete except
     * for listed chats with no stored version, reported in missingChatIds. If the account changes
     * between pages (409 EXPORT_CHANGED), the export starts again, up to three times.
     */
    async exportIndexed(): Promise<IndexedChatExport> {
      const limit = String(options.exportPageSize ?? EXPORT_PAGE_SIZE);
      for (let attempt = 1; ; attempt += 1) {
        try {
          const { first, chats, missingChatIds } = await readExportPages(async (cursor) => {
            const page = await call('GET', '/v2/chat-export', 'chat_export', { inventory: 'indexed', limit, ...(cursor ? { cursor } : {}) });
            if (page?.format !== INDEXED_EXPORT_FORMAT) {
              throw new Error('This TEE must return an indexed export to migrate.');
            }
            return page as IndexedChatExport & { nextCursor?: unknown };
          }, options.exportLimits);
          // The history is on the first page only.
          const { nextCursor: _nextCursor, ...joined } = first as IndexedChatExport & { nextCursor?: unknown };
          return { ...joined, chats, missingChatIds };
        } catch (error) {
          if (attempt >= 3 || !hasCode(error, 'EXPORT_CHANGED')) throw error;
        }
      }
    },
    // Pre-V2 plaintext chats (lib/chat/plaintextUpgrade.ts). legacyMigration lets an encrypted-only
    // account still read them.
    listPlaintextChats(): Promise<unknown> {
      return call('GET', '/chat-history', 'chat_history_read', { legacyMigration: '1' });
    },
    getPlaintextChat(chatId: string): Promise<unknown> {
      return call('GET', '/chat', 'chat_read', { chatId, legacyMigration: '1' });
    },
    activateEncryptedChats() {
      return call('POST', '/v2/chat-mode/activate', 'chat_mode_activate', {}, true);
    },
    /** Every plaintext chat and the plaintext list. Only upgradePlaintextChats may call this. */
    deletePlaintextChats() {
      return call('DELETE', '/v2/chats', 'chats_delete_v2', { scope: 'plaintext' }, true);
    },
    getChat(chatId: string): Promise<EncryptedChatDocumentV2 | null> {
      return call('GET', '/v2/chat', 'chat_read', { chatId, fresh: '1' }).then(
        (payload) => payload?.document ?? null,
        (error) => {
          if (notFound(error)) return null;
          throw error;
        }
      );
    },
    getHistory(): Promise<EncryptedChatHistoryDocumentV2 | null> {
      return call('GET', '/v2/chat-history', 'chat_history_read', { fresh: '1' }).then(
        (payload) => payload?.document ?? null,
        (error) => {
          if (notFound(error)) return null;
          throw error;
        }
      );
    },
    // Writes are signed over their exact body. A wallet-format write over an account-format
    // version during a rollback carries the rollback token.
    putChat(chatId: string, document: EncryptedChatDocumentV2, expectedRevision: number, rollbackToken?: string) {
      return call('PUT', '/v2/chat', 'chat_write', { chatId, document, expectedRevision, ...(rollbackToken ? { rollbackToken } : {}) }, true);
    },
    putHistory(document: EncryptedChatHistoryDocumentV2, expectedRevision: number, rollbackToken?: string) {
      return call('PUT', '/v2/chat-history', 'chat_history_write', { document, expectedRevision, ...(rollbackToken ? { rollbackToken } : {}) }, true);
    },
  };
}

function hasCode(error: unknown, ...codes: string[]): error is StorageApiError {
  return error instanceof StorageApiError && codes.includes(error.code ?? '');
}

function requireManifest(state: AccountKeysState) {
  if (!state.manifest) throw new Error('Account-key storage is not active.');
  return state.manifest;
}

type Target = 'account' | 'legacy';

function isSettled(document: { keyEpoch?: unknown; accountKeyId?: unknown }, keyring: ChatKeyring, target: Target) {
  return target === 'legacy'
    ? !isAccountFormatDocument(document)
    : document.accountKeyId === keyring.account?.accountKeyId && document.keyEpoch === keyring.account?.keyEpoch;
}

/**
 * Re-encrypt one document into the target format with a fresh document key and a conditional
 * write, after checking the result decrypts to the same content. Returns the stored revision,
 * or null after a conflict (the caller tries again in its next round).
 */
async function convertDocument<T extends { revision: number; keyEpoch?: number; accountKeyId?: string }, P extends { revision: number }>(
  document: T,
  keyring: ChatKeyring,
  target: Target,
  decrypt: (document: T) => P,
  encrypt: (plain: P, writer: ChatKeyring) => T,
  put: (document: T, expectedRevision: number) => Promise<unknown>,
  edit: (plain: P) => P = (plain) => plain
) {
  const current = storedRevision(document);
  const plain = edit({ ...decrypt(document), revision: current + 1 });
  const next = encrypt(plain, { ...keyring, writeFormat: target });
  if (JSON.stringify(decrypt(next)) !== JSON.stringify(plain)) {
    throw new Error('A converted chat did not decrypt to the same content.');
  }
  try {
    await put(next, current);
    return plain.revision;
  } catch (error) {
    if (!hasCode(error, 'REVISION_CONFLICT')) throw error;
    return null;
  }
}

async function convertChat(
  chatId: string,
  document: EncryptedChatDocumentV2,
  keyring: ChatKeyring,
  transport: StorageTransport,
  target: Target,
  random: RandomSource
) {
  if (isSettled(document, keyring, target)) return storedRevision(document);
  return convertDocument(
    document,
    keyring,
    target,
    (doc) => decryptChatDocument(doc, keyring, chatId),
    (plain, writer) => encryptChatDocument({ ...plain, userWrapKey: writer, random }),
    (doc, expected) => transport.putChat(chatId, doc, expected)
  );
}

/**
 * Re-encrypt every indexed chat, then the history, into the target format. Listed chats with
 * no stored version are dropped from a history that gets rewritten anyway. Returns the
 * inventory to commit and whether any write lost a race.
 */
async function convertArchive(
  archive: IndexedChatExport,
  keyring: ChatKeyring,
  transport: StorageTransport,
  target: Target,
  random: RandomSource,
  onProgress?: (progress: { done: number; total: number }) => void
) {
  const history = archive.history?.document ?? null;
  const missing = new Set(archive.missingChatIds ?? []);
  const total = archive.chats.length + 1;
  const inventory: CommitInventory = { historyRevision: storedRevision(history), chats: [] };
  let conflicts = false;
  let done = 0;
  for (const { chatId, document } of archive.chats) {
    const revision = await convertChat(chatId, document, keyring, transport, target, random);
    if (revision === null) conflicts = true;
    else inventory.chats.push({ chatId, revision });
    onProgress?.({ done: ++done, total });
  }
  let historyRevision: number | null = inventory.historyRevision;
  if (history && !isSettled(history, keyring, target)) {
    historyRevision = await convertDocument(
      history,
      keyring,
      target,
      (doc) => decryptChatHistoryDocument(doc, keyring),
      (plain, writer) => encryptChatHistoryDocument({ ...plain, userWrapKey: writer, random }),
      (doc, expected) => transport.putHistory(doc, expected),
      (plain) => ({ ...plain, items: plain.items.filter((item) => !missing.has(item.id)) })
    );
  }
  if (historyRevision === null) conflicts = true;
  else inventory.historyRevision = historyRevision;
  onProgress?.({ done: total, total });
  return { inventory, conflicts };
}

/**
 * Convert chats named by the server. For the account format, also list any the history misses
 * and convert the history itself (retire needs all of it).
 */
async function convertListedChats(
  chatIds: string[],
  keyring: ChatKeyring,
  transport: StorageTransport,
  target: Target,
  random: RandomSource
) {
  for (const chatId of chatIds) {
    const document = await transport.getChat(chatId);
    if (document) await convertChat(chatId, document, keyring, transport, target, random);
  }
  if (target !== 'account') return;
  const history = await transport.getHistory();
  const plain: PlainChatHistoryDocumentV2 = history
    ? decryptChatHistoryDocument(history, keyring)
    : { revision: 0, createdAt: Date.now(), updatedAt: Date.now(), items: [] };
  const listed = new Set(plain.items.map((item) => item.id));
  const added: PlainChatHistoryDocumentV2['items'] = [];
  for (const chatId of chatIds.filter((id) => !listed.has(id))) {
    const document = await transport.getChat(chatId);
    if (!document) continue;
    const chat = decryptChatDocument(document, keyring, chatId);
    added.push({
      id: chatId,
      title: createHistoryTitleFromMessages(chat.messages),
      createdAt: chat.createdAt,
      updatedAt: chat.updatedAt,
      parentChatId: chat.parentChatId ?? null,
      branchedFromMessageId: chat.branchedFromMessageId ?? null,
      isPinned: false,
      pinnedAt: null,
    });
  }
  if (!added.length && (!history || isSettled(history, keyring, target))) return;
  const next = encryptChatHistoryDocument({
    ...plain,
    revision: storedRevision(history) + 1,
    updatedAt: Date.now(),
    items: [...plain.items, ...added],
    userWrapKey: { ...keyring, writeFormat: 'account' },
    random,
  });
  await transport.putHistory(next, storedRevision(history)).catch((error) => {
    if (!hasCode(error, 'REVISION_CONFLICT')) throw error;
  });
}

export type AccountKeySetup = { account: AccountKeyMaterial; recoveryKey: Uint8Array };

export function prepareAccountKeySetup(random: RandomSource = randomBytes): AccountKeySetup {
  return { account: generateAccountKey(random), recoveryKey: random(32) };
}

type RunnerOptions = {
  userHash: string;
  transport: StorageTransport;
  walletWrapKey: () => Promise<Uint8Array>;
  deviceStore?: DeviceKeyStore | null;
  recoveryKey?: Uint8Array | null;
  random?: RandomSource;
  onProgress?: (progress: { done: number; total: number }) => void;
  onWarning?: (message: string) => void;
  rollbackTokens?: RollbackTokenStore | null;
};

type MigrationOptions = RunnerOptions & { setup?: AccountKeySetup | null; confirmation?: string };

/**
 * Resumable and idempotent. Starting needs a setup whose recovery key the user typed back.
 * Resuming needs the account key from this device or the recovery key.
 */
export async function migrateToAccountKey(options: MigrationOptions): Promise<AccountKeysState> {
  // The panel wipes its key arrays when the drawer closes, so the run works on copies taken before
  // its first await: a wiped array would encrypt every remaining chat under 32 zero bytes.
  const recoveryKey = options.recoveryKey?.slice();
  const setup = options.setup && {
    account: { ...options.setup.account, key: options.setup.account.key.slice() },
    recoveryKey: options.setup.recoveryKey.slice(),
  };
  try {
    return await runMigration({ ...options, setup, recoveryKey });
  } finally {
    for (const key of [recoveryKey, setup?.account.key, setup?.recoveryKey]) key?.fill(0);
  }
}

async function runMigration(options: MigrationOptions): Promise<AccountKeysState> {
  const { userHash, transport, deviceStore, onWarning } = options;
  const random = options.random ?? randomBytes;
  let state = await transport.getState();
  if (state.storageEpoch === 'committed' || state.storageEpoch === 'retired') return state;
  const walletKey = await options.walletWrapKey();
  let account: AccountKeyMaterial | null = null;
  if (state.storageEpoch === 'legacy') {
    const { setup } = options;
    if (!setup) throw new Error('Save and confirm your recovery key first.');
    if (!equalBytes(parseRecoveryKey(options.confirmation ?? ''), setup.recoveryKey)) {
      throw new Error('The recovery key you entered does not match.');
    }
    // Refuse to start unless every stored indexed chat is readable today.
    const archive = await transport.exportIndexed();
    for (const { chatId, document } of archive.chats) decryptChatDocument(document, walletKey, chatId);
    if (archive.history?.document) decryptChatHistoryDocument(archive.history.document, walletKey);
    state = await transport
      .putManifest(0, {
        version: 1,
        keyEpoch: setup.account.keyEpoch,
        accountKeyId: setup.account.accountKeyId,
        wraps: [wrapAccountKey(userHash, setup.account, setup.recoveryKey, random)],
      })
      .catch((error) => {
        // The recovery key shown here never protected anything: say which one counts.
        if (hasCode(error, 'REVISION_CONFLICT')) {
          throw new Error('Another device started this migration first. Keep the recovery key it showed you and resume.');
        }
        throw error;
      });
    account = setup.account;
    await deviceStore?.save(userHash, setup.account).catch(() => {
      onWarning?.(DEVICE_SAVE_WARNING);
    });
  }
  for (let round = 0; round < MAX_ROUNDS; round += 1) {
    if (round > 0) state = await transport.getState();
    if (state.storageEpoch === 'committed' || state.storageEpoch === 'retired') return state;
    const manifest = requireManifest(state);
    if (account?.accountKeyId !== manifest.accountKeyId) {
      account = await unlockAccountKey({ userHash, manifest, deviceStore, recoveryKey: options.recoveryKey, onWarning });
    }
    const keyring: ChatKeyring = { userHash, walletWrapKey: walletKey, account, writeFormat: 'account' };
    const archive = await transport.exportIndexed();
    const { inventory, conflicts } = await convertArchive(archive, keyring, transport, 'account', random, options.onProgress);
    if (conflicts) continue;
    try {
      const committed = await transport.transition('commit', manifest.revision, inventory);
      // A commit ends any rollback, so this device's rollback token can never be used again.
      await options.rollbackTokens?.save(userHash, null);
      return committed;
    } catch (error) {
      if (!hasCode(error, 'REVISION_CONFLICT', 'INVENTORY_MISMATCH')) throw error;
    }
  }
  throw new Error('Chats kept changing during the migration. Close other devices and resume.');
}

/** A rollback this device started: the secret token, the hash its reopen stored, and when. */
export type RollbackTokenRecord = { token: string; tokenHash: string; accountKeyId: string; createdAt: number };
/** Device-local: in memory, plus a record so a crash can resume (docs/ACCOUNT_KEYS.md section 11). */
export type RollbackTokenStore = {
  load(userHash: string): Promise<RollbackTokenRecord | null>;
  save(userHash: string, record: RollbackTokenRecord | null): Promise<void>;
};
export const ROLLBACK_TOKEN_TTL_MS = 24 * 60 * 60 * 1000;

export class RollbackResumeRequiredError extends Error {
  readonly startedAt: number;
  constructor(startedAt: number) {
    super('A rollback this device started in an earlier session is still pending. Confirm to resume it.');
    this.name = 'RollbackResumeRequiredError';
    this.startedAt = startedAt;
  }
}

export function rollbackTokenHash(token: string) {
  return bytesToHex(sha256(hexToBytes(token)));
}

/**
 * The rollback this device started for this manifest, if its token still applies: the manifest is
 * reopened with this token's hash, for the same key, less than 24 hours ago. A device that keeps its
 * pin through its own rollback accepts `migrating` only when this returns a record (section 11).
 */
export function ownRollbackToken(record: RollbackTokenRecord | null, manifest: AccountKeyManifest | null, now = Date.now()) {
  if (!manifest?.rollbackPending || record?.tokenHash !== manifest.rollbackTokenHash) return null;
  return freshRollbackToken(record, manifest.accountKeyId, now);
}

/** A token this device holds for `accountKeyId`, less than 24 hours after its reopen. */
export function freshRollbackToken(record: RollbackTokenRecord | null, accountKeyId: string | null | undefined, now = Date.now()) {
  if (!record || record.accountKeyId !== accountKeyId) return null;
  return now >= record.createdAt && now - record.createdAt < ROLLBACK_TOKEN_TTL_MS ? record : null;
}

/** The user cancels or abandons the rollback: its token can never be used again. */
export async function cancelRollback(userHash: string, tokens: RollbackTokenStore | null | undefined) {
  await tokens?.save(userHash, null);
}

function withRollbackToken(transport: StorageTransport, token: string): StorageTransport {
  return {
    ...transport,
    putChat: (chatId, document, expected) => transport.putChat(chatId, document, expected, token),
    putHistory: (document, expected) => transport.putHistory(document, expected, token),
  };
}

/**
 * Before retirement only. Every key is collected before any state changes, so a dismissed
 * prompt changes nothing. Then: reopen with the hash of a fresh rollback token (which lets
 * wallet-format writes carrying the token replace account-format versions), convert everything
 * back with fresh document keys, and roll back. The server refuses while any current version is
 * account format, and the runner converts what it names. A rollback this device started earlier
 * resumes only with resumeConfirmed, within 24 hours. The pin is kept until the rollback completes.
 */
export async function rollbackAccountKeyMigration(options: RunnerOptions & { resumeConfirmed?: boolean }) {
  const { userHash, transport, deviceStore } = options;
  const tokens = options.rollbackTokens ?? null;
  const random = options.random ?? randomBytes;
  let state = await transport.getState();
  if (state.storageEpoch === 'legacy') {
    // Legacy under this device's pin, with its own fresh token for the pinned key: its rollback
    // completed and the final response was lost. Finish it here: drop the pin and device record.
    const pin = (await deviceStore?.loadPin?.(userHash)) ?? null;
    const stored = tokens ? await tokens.load(userHash).catch(() => null) : null;
    if (pin?.storageEpoch === 'committed' && freshRollbackToken(stored, pin.accountKeyId)) {
      // Storage must really be legacy, not a withheld manifest: the server refuses (503) while
      // account-format versions are still stored, and may now show the manifest it withheld. Either
      // way the pin stays.
      if ((await transport.getState(true)).storageEpoch !== 'legacy') throw new StorageRegressedError();
      await deviceStore?.clear(userHash);
      await deviceStore?.savePin?.(userHash, null);
    }
    await tokens?.save(userHash, null);
    return state;
  }
  if (state.storageEpoch === 'retired') {
    throw new Error('The wallet key is retired, so the migration can no longer be rolled back.');
  }
  const walletKey = await options.walletWrapKey();
  const account = await unlockAccountKey({
    userHash,
    manifest: requireManifest(state),
    deviceStore,
    recoveryKey: options.recoveryKey,
    onWarning: options.onWarning,
  });
  const keyring: ChatKeyring = { userHash, walletWrapKey: walletKey, account, writeFormat: 'legacy' };
  const stored = tokens ? await tokens.load(userHash).catch(() => null) : null;
  let own = ownRollbackToken(stored, requireManifest(state));
  if (own && !options.resumeConfirmed) throw new RollbackResumeRequiredError(own.createdAt);
  if (!own) {
    // Start the rollback, or take over one this device cannot finish, with a fresh token.
    const token = bytesToHex(random(32));
    own = { token, tokenHash: rollbackTokenHash(token), accountKeyId: requireManifest(state).accountKeyId, createdAt: Date.now() };
    await tokens?.save(userHash, own);
    state = await transport.transition('reopen', requireManifest(state).revision, undefined, own.tokenHash);
  }
  const writer = withRollbackToken(transport, own.token);
  for (let round = 1; ; round += 1) {
    const { conflicts } = await convertArchive(await transport.exportIndexed(), keyring, writer, 'legacy', random, options.onProgress);
    if (!conflicts) {
      try {
        const result = await transport.transition('rollback', requireManifest(state).revision);
        await deviceStore?.clear(userHash);
        await deviceStore?.savePin?.(userHash, null);
        await tokens?.save(userHash, null);
        return result;
      } catch (error) {
        if (hasCode(error, 'ROLLBACK_INCOMPLETE')) {
          const chatIds = (error.details.chatIds as string[] | undefined) ?? [];
          await convertListedChats(chatIds, keyring, writer, 'legacy', random);
        } else if (!hasCode(error, 'REVISION_CONFLICT')) {
          throw error;
        }
      }
    }
    if (round >= MAX_ROUNDS) throw new Error('Chats kept changing. Close other devices and retry.');
    state = await transport.getState();
  }
}

/**
 * Retirement deletes the last copies the device key opens, so the chat list and every listed chat
 * must open with the account key alone. Copies still in the device-key format are left to the
 * server, which names them for conversion.
 */
async function requireAccountKeyOpensAll(keyring: ChatKeyring, transport: StorageTransport) {
  const archive = await transport.exportIndexed().catch(async (error) => {
    // There is nothing to export after "delete all chats".
    if (error instanceof StorageApiError && error.status === 409 && !(await transport.getHistory())) return null;
    throw error;
  });
  if (!archive) return;
  const opens = (document: { keyEpoch?: unknown; accountKeyId?: unknown }, open: () => unknown) => {
    if (!isAccountFormatDocument(document)) return true;
    try {
      open();
      return true;
    } catch {
      return false;
    }
  };
  const history = archive.history?.document;
  if (history && !opens(history, () => decryptChatHistoryDocument(history, keyring))) {
    throw new Error('Your chat list does not open with your account key, so the copies under the device key were kept.');
  }
  const unreadable = archive.chats.filter(({ chatId, document }) => !opens(document, () => decryptChatDocument(document, keyring, chatId)));
  if (unreadable.length) {
    throw new Error(`${unreadable.length} of your chats do not open with your account key, so the copies under the device key were kept.`);
  }
}

/**
 * Irreversible. The user proves they hold the recovery key. Chats still in the wallet format,
 * including unindexed ones, are converted and listed first, because retirement never deletes
 * a current version. An interrupted cleanup (cleanupPending) is finished by repeating.
 */
export async function retireWalletKey(options: Omit<RunnerOptions, 'recoveryKey'> & { recoveryKey: string }) {
  const { userHash, transport } = options;
  const random = options.random ?? randomBytes;
  const memory = createPlaintextUpgradeMemory();
  let state = await transport.getState();
  if (state.storageEpoch !== 'committed' && state.storageEpoch !== 'retired') {
    throw new Error('Finish the migration before retiring the wallet key.');
  }
  const account = unwrapAccountKey(userHash, requireManifest(state), parseRecoveryKey(options.recoveryKey));
  const keyring: ChatKeyring = { userHash, walletWrapKey: null, account, writeFormat: 'account' };
  for (let round = 1; ; round += 1) {
    try {
      await requireAccountKeyOpensAll(keyring, transport);
      const result = await transport.transition('retire', requireManifest(state).revision);
      if (!result.manifest?.cleanupPending) return result;
      state = result;
    } catch (error) {
      if (hasCode(error, 'RETIRE_INCOMPLETE')) {
        const chatIds = (error.details.chatIds as string[] | undefined) ?? [];
        if (chatIds.length || error.details.history === true) {
          const both = { ...keyring, walletWrapKey: await options.walletWrapKey() };
          await convertListedChats(chatIds, both, transport, 'account', random);
        }
        // Pre-V2 plaintext chats remain. Copy the ones without an encrypted version, compare the
        // rest with theirs, and only then delete the originals.
        if (error.details.legacyPlaintext === true) {
          await upgradePlaintextChats({ transport, keyring, memory, random, activate: false, deleteOriginals: true });
        }
      } else if (!hasCode(error, 'REVISION_CONFLICT', 'STORAGE_UNAVAILABLE')) {
        throw error;
      }
      state = await transport.getState();
    }
    if (round >= MAX_ROUNDS) throw new Error('Retirement is not finished yet. Try again later.');
  }
}

/**
 * A new recovery key, made on a device that still holds the account key. The old one stops working.
 * The device's key must open the stored chat list first: its new wrap replaces the only other way
 * to the account key.
 */
export async function replaceRecoveryKey(options: {
  userHash: string;
  transport: StorageTransport;
  deviceStore: DeviceKeyStore;
  recoveryKey: Uint8Array;
  confirmation: string;
  random?: RandomSource;
}): Promise<AccountKeysState> {
  const { userHash, transport, deviceStore } = options;
  // A copy, because the panel wipes its array when the drawer closes.
  const recoveryKey = options.recoveryKey.slice();
  if (!equalBytes(parseRecoveryKey(options.confirmation), recoveryKey)) {
    throw new Error('The recovery key you entered does not match.');
  }
  const state = await transport.getState();
  if (state.storageEpoch !== 'committed' && state.storageEpoch !== 'retired') {
    throw new Error('Finish the migration before replacing the recovery key.');
  }
  const manifest = requireManifest(state);
  const account = await unlockAccountKey({ userHash, manifest, deviceStore });
  const history = await transport.getHistory();
  if (history) decryptChatHistoryDocument(history, { userHash, account, writeFormat: 'account' });
  const updated = await transport.putManifest(manifest.revision, {
    version: 1,
    keyEpoch: account.keyEpoch,
    accountKeyId: account.accountKeyId,
    wraps: [wrapAccountKey(userHash, account, recoveryKey, options.random)],
  });
  const opened = unwrapAccountKey(userHash, requireManifest(updated), recoveryKey);
  if (!equalBytes(opened.key, account.key)) {
    throw new Error('The new recovery key could not be verified. Keep the old one and try again.');
  }
  return updated;
}
