import { Buffer } from 'buffer';
import { xchacha20poly1305 } from '@noble/ciphers/chacha';
import { hkdf } from '@noble/hashes/hkdf';
import { sha256 } from '@noble/hashes/sha2';
import { bytesToHex, hexToBytes, randomBytes, utf8ToBytes } from '@noble/hashes/utils';

export const ENCRYPTED_CHAT_V2_VERSION = 2;
type ChatDocumentVersionV2 = typeof ENCRYPTED_CHAT_V2_VERSION | '2' | 'v2';

export function isChatDocumentVersionV2(value: unknown): value is ChatDocumentVersionV2 {
  return value === ENCRYPTED_CHAT_V2_VERSION || value === '2' || value === 'v2';
}

export const ENCRYPTED_CHAT_V2_ALGORITHM = 'xchacha20poly1305';
export const ENCRYPTED_CHAT_KEY_WRAP_AAD = 'pryv/chat-key-wrap/v1';
export const ENCRYPTED_CHAT_MESSAGE_AAD = 'pryv/chat-message/v1';
export const ENCRYPTED_CHAT_HISTORY_AAD = 'pryv/chat-history/v1';
export const PROMPT_RESULT_ENCRYPTION_VERSION = 1;
export const PROMPT_RESULT_AAD_PREFIX = 'pryv/prompt-result/v1';
export const PROMPT_OUTBOX_AAD = 'pryv/prompt-outbox/v1';

const XCHACHA_KEY_BYTES = 32;
const XCHACHA_NONCE_BYTES = 24;
const WRAP_KEY_CACHE = new Map<string, Uint8Array>();
const WRAP_KEY_PROMISE_CACHE = new Map<string, Promise<Uint8Array>>();
const ACCOUNT_KEY_CACHE = new Map<string, AccountKeyMaterial>();
const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

// Account keys (docs/ACCOUNT_KEYS.md in pryv-chat-ui): an independent random key replaces the
// "wallet" wrap key, which the web derives from a wallet and this app draws at random for each
// device (deviceWrapKey.ts). A keyring carries whichever keys the storage epoch needs.
export type AccountKeyMaterial = { key: Uint8Array; keyEpoch: number; accountKeyId: string };
export type ChatKeyring = {
  userHash: string;
  walletWrapKey?: Uint8Array | null;
  account?: AccountKeyMaterial | null;
  writeFormat: 'legacy' | 'account';
};
export type ChatStorageKeys = Uint8Array | ChatKeyring;
export type RandomSource = (length: number) => Uint8Array;

export type EncryptedValueEnvelope = {
  algorithm: typeof ENCRYPTED_CHAT_V2_ALGORITHM;
  nonce: string;
  ciphertext: string;
  aad: string;
};

export type WrappedChatKeyEnvelope = {
  algorithm: typeof ENCRYPTED_CHAT_V2_ALGORITHM;
  nonce: string;
  wrappedKey: string;
  aad: string;
};

export type EncryptedChatMessageRecord = {
  id: string;
  role: string;
  createdAt: number;
  content: EncryptedValueEnvelope;
  summary?: EncryptedValueEnvelope;
};

export type EncryptedChatDocumentV2 = {
  version: ChatDocumentVersionV2;
  chatId: string;
  revision: number;
  createdAt: number;
  updatedAt: number;
  parentChatId?: string | null;
  branchedFromMessageId?: string | null;
  keyEpoch?: number;
  accountKeyId?: string;
  encryption: WrappedChatKeyEnvelope;
  messages: EncryptedChatMessageRecord[];
  piiParameters?: EncryptedValueEnvelope;
};

export type EncryptedChatHistoryItemV2 = {
  id: string;
  createdAt: number;
  updatedAt: number;
  parentChatId?: string | null;
  branchedFromMessageId?: string | null;
  isPinned: boolean;
  pinnedAt: number | null;
  title: EncryptedValueEnvelope;
};

export type EncryptedChatHistoryDocumentV2 = {
  version: ChatDocumentVersionV2;
  revision: number;
  createdAt: number;
  updatedAt: number;
  keyEpoch?: number;
  accountKeyId?: string;
  encryption: WrappedChatKeyEnvelope;
  items: EncryptedChatHistoryItemV2[];
};

export type PlainChatMessage = {
  id: string;
  role: string;
  createdAt: number;
  content: string;
  summary?: string;
};

export type EncryptedChatSnapshotMessage = PlainChatMessage & {
  role: 'user' | 'assistant';
  metadata?: Record<string, any>;
};

export type PlainChatDocumentV2 = {
  chatId: string;
  revision: number;
  createdAt: number;
  updatedAt: number;
  parentChatId?: string | null;
  branchedFromMessageId?: string | null;
  messages: PlainChatMessage[];
  piiParameters: Record<string, string>;
};

export type PlainChatHistoryItemV2 = {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  parentChatId?: string | null;
  branchedFromMessageId?: string | null;
  isPinned: boolean;
  pinnedAt: number | null;
};

export type PlainChatHistoryDocumentV2 = {
  revision: number;
  createdAt: number;
  updatedAt: number;
  items: PlainChatHistoryItemV2[];
};

export type PromptResultEncryptionRequest = {
  version: typeof PROMPT_RESULT_ENCRYPTION_VERSION;
  algorithm: typeof ENCRYPTED_CHAT_V2_ALGORITHM;
  key: string;
};

export type EncryptedPromptResultEnvelope = EncryptedValueEnvelope & {
  version?: typeof PROMPT_RESULT_ENCRYPTION_VERSION;
};

type WrapKeyOptions = {
  walletAddress: string;
  userHash: string;
  // The random 32-byte key this device stores for the account (lib/chat/deviceWrapKey.ts).
  loadKey: () => Promise<Uint8Array>;
};

type EncryptChatOptions = Omit<PlainChatDocumentV2, 'piiParameters'> & {
  piiParameters?: Record<string, string>;
  chatKey?: Uint8Array;
  userWrapKey: ChatStorageKeys;
  random?: RandomSource;
};

type EncryptChatHistoryOptions = PlainChatHistoryDocumentV2 & {
  historyKey?: Uint8Array;
  userWrapKey: ChatStorageKeys;
  random?: RandomSource;
};

type SnapshotMessageInput = {
  id?: string | null;
  role?: string | null;
  createdAt?: number | null;
  content?: string | null;
  summary?: string | null;
  metadata?: Record<string, any>;
};

function normalizeSnapshotMessage(
  message: SnapshotMessageInput | null | undefined
): EncryptedChatSnapshotMessage | null {
  if (!message) {
    return null;
  }

  const role = message.role === 'user' || message.role === 'assistant' ? message.role : null;
  const id = typeof message.id === 'string' ? message.id.trim() : '';
  if (!role || !id || typeof message.content !== 'string') {
    return null;
  }

  return {
    id,
    role,
    createdAt:
      typeof message.createdAt === 'number' && Number.isFinite(message.createdAt)
        ? message.createdAt
        : 0,
    content: message.content,
    ...(typeof message.summary === 'string' && message.summary.trim().length > 0
      ? { summary: message.summary }
      : {}),
    ...(message.metadata && typeof message.metadata === 'object' && !Array.isArray(message.metadata)
      ? { metadata: message.metadata }
      : {}),
  };
}

/** Union of two message lists by id (the local copy wins for the same id), ordered by createdAt. */
export function mergeChatMessagesById<T extends { id: string; createdAt: number }>(stored: T[], local: T[]): T[] {
  const byId = new Map<string, { message: T; sequence: number }>();
  [...stored, ...local].forEach((message, sequence) => byId.set(message.id, { message, sequence }));
  return [...byId.values()]
    .sort((a, b) => a.message.createdAt - b.message.createdAt || a.sequence - b.sequence)
    .map(({ message }) => message);
}

export function buildEncryptedChatSnapshotMessages({
  baseMessages,
  submittedUserMessage,
  completedAssistantMessage,
}: {
  baseMessages: SnapshotMessageInput[];
  submittedUserMessage: SnapshotMessageInput;
  completedAssistantMessage: SnapshotMessageInput;
}): EncryptedChatSnapshotMessage[] {
  const byId = new Map<string, { message: EncryptedChatSnapshotMessage; sequence: number }>();
  const candidates = [...baseMessages, submittedUserMessage, completedAssistantMessage];

  candidates.forEach((candidate, sequence) => {
    const normalized = normalizeSnapshotMessage(candidate);
    if (!normalized) {
      return;
    }
    byId.set(normalized.id, { message: normalized, sequence });
  });

  return Array.from(byId.values())
    .sort((a, b) => a.message.createdAt - b.message.createdAt || a.sequence - b.sequence)
    .map(({ message }) => message);
}

const BASE64URL_UNPADDED_RE = /^[A-Za-z0-9_-]+$/;

export function normalizeWalletAddress(address?: string | null) {
  return String(address || '').trim().toLowerCase();
}

function bytesToBase64Url(bytes: Uint8Array) {
  return Buffer.from(bytes)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

function base64UrlToBytes(value: string) {
  if (
    typeof value !== 'string' ||
    !value ||
    !BASE64URL_UNPADDED_RE.test(value) ||
    value.length % 4 === 1
  ) {
    throw new Error('Invalid base64url encoding');
  }
  const normalized = `${value}${'='.repeat((4 - (value.length % 4)) % 4)}`
    .replace(/-/g, '+')
    .replace(/_/g, '/');
  const bytes = new Uint8Array(Buffer.from(normalized, 'base64'));
  if (bytesToBase64Url(bytes) !== value) {
    throw new Error('Non-canonical base64url encoding');
  }
  return bytes;
}

function ensureBytes(value: Uint8Array, label: string, expectedLength: number) {
  if (!(value instanceof Uint8Array) || value.length !== expectedLength) {
    throw new Error(`Invalid ${label} length`);
  }
}

function ensureNonZeroKey(value: Uint8Array, label: string) {
  ensureBytes(value, label, XCHACHA_KEY_BYTES);
  let nonZero = 0;
  for (const byte of value) nonZero |= byte;
  if (nonZero === 0) {
    throw new Error(`Invalid all-zero ${label}`);
  }
}

export function encryptBytes(
  plaintext: Uint8Array,
  cipherInput: Uint8Array,
  aad: string,
  nonce?: Uint8Array,
): EncryptedValueEnvelope {
  ensureNonZeroKey(cipherInput, 'XChaCha20-Poly1305 input material');
  const resolvedNonce = nonce ?? randomBytes(XCHACHA_NONCE_BYTES);
  ensureBytes(resolvedNonce, 'XChaCha20-Poly1305 nonce', XCHACHA_NONCE_BYTES);
  const cipher = xchacha20poly1305(cipherInput, resolvedNonce, utf8ToBytes(aad));
  const ciphertext = cipher.encrypt(plaintext);
  return {
    algorithm: ENCRYPTED_CHAT_V2_ALGORITHM,
    nonce: bytesToBase64Url(resolvedNonce),
    ciphertext: bytesToBase64Url(ciphertext),
    aad: bytesToBase64Url(utf8ToBytes(aad)),
  };
}

function bytesEqual(a: Uint8Array, b: Uint8Array) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

export function decryptBytes(
  envelope: EncryptedValueEnvelope | WrappedChatKeyEnvelope,
  cipherInput: Uint8Array,
  expectedAad: string,
) {
  ensureNonZeroKey(cipherInput, 'XChaCha20-Poly1305 input material');
  if (typeof expectedAad !== 'string' || !expectedAad) {
    throw new Error('Explicit expectedAad is required');
  }
  const ciphertext = 'ciphertext' in envelope ? envelope.ciphertext : envelope.wrappedKey;
  const nonce = base64UrlToBytes(String(envelope.nonce || ''));
  ensureBytes(nonce, 'XChaCha20-Poly1305 nonce', XCHACHA_NONCE_BYTES);
  if (envelope.algorithm !== ENCRYPTED_CHAT_V2_ALGORITHM) throw new Error('Unsupported encryption suite');
  const aadBytes = utf8ToBytes(expectedAad);
  if (envelope.aad !== undefined) {
    if (typeof envelope.aad !== 'string' || !envelope.aad) {
      throw new Error('Unexpected encrypted field context');
    }
    if (!bytesEqual(base64UrlToBytes(envelope.aad), aadBytes)) {
      throw new Error('Unexpected encrypted field context');
    }
  }
  const cipher = xchacha20poly1305(cipherInput, nonce, aadBytes);
  return cipher.decrypt(base64UrlToBytes(ciphertext));
}

export async function getUserWrapKey(options: WrapKeyOptions) {
  const normalizedWallet = normalizeWalletAddress(options.walletAddress);
  const userHash = String(options.userHash || '').trim();
  if (!normalizedWallet || !userHash) {
    throw new Error('walletAddress and userHash are required for the encrypted chat key');
  }

  const cacheKey = `${normalizedWallet}:${userHash}`;
  const existing = WRAP_KEY_CACHE.get(cacheKey);
  if (existing) {
    return existing.slice();
  }

  async function copyUnlockedKey(unlock: Promise<Uint8Array>) {
    const key = await unlock;
    if (WRAP_KEY_CACHE.get(cacheKey) !== key) throw new Error('Wallet session changed.');
    return key.slice();
  }

  const inFlight = WRAP_KEY_PROMISE_CACHE.get(cacheKey);
  if (inFlight) return copyUnlockedKey(inFlight);

  const promise: Promise<Uint8Array> = Promise.resolve().then(async () => {
    const wrapKey = await options.loadKey();
    if (WRAP_KEY_PROMISE_CACHE.get(cacheKey) !== promise) throw new Error('Wallet session changed.');
    WRAP_KEY_CACHE.set(cacheKey, wrapKey);
    return wrapKey;
  }).finally(() => {
    if (WRAP_KEY_PROMISE_CACHE.get(cacheKey) === promise) WRAP_KEY_PROMISE_CACHE.delete(cacheKey);
  });

  WRAP_KEY_PROMISE_CACHE.set(cacheKey, promise);
  return copyUnlockedKey(promise);
}

export function clearUserWrapKeyCache(walletAddress?: string | null, userHash?: string | null) {
  const normalizedWallet = normalizeWalletAddress(walletAddress);
  const normalizedUserHash = String(userHash || '').trim();
  if (!normalizedWallet || !normalizedUserHash) {
    for (const key of WRAP_KEY_CACHE.values()) key.fill(0);
    WRAP_KEY_CACHE.clear();
    WRAP_KEY_PROMISE_CACHE.clear();
    for (const account of ACCOUNT_KEY_CACHE.values()) account.key.fill(0);
    ACCOUNT_KEY_CACHE.clear();
    return;
  }

  const cacheKey = `${normalizedWallet}:${normalizedUserHash}`;
  WRAP_KEY_CACHE.get(cacheKey)?.fill(0);
  WRAP_KEY_CACHE.delete(cacheKey);
  WRAP_KEY_PROMISE_CACHE.delete(cacheKey);
  forgetAccountKey(normalizedUserHash);
}

// In-memory account keys, cleared with the wallet key cache on sign-out.
export function rememberAccountKey(userHash: string, account: AccountKeyMaterial) {
  forgetAccountKey(userHash);
  ACCOUNT_KEY_CACHE.set(userHash, { ...account, key: account.key.slice() });
}

export function recallAccountKey(userHash: string, accountKeyId: string, keyEpoch: number) {
  const cached = ACCOUNT_KEY_CACHE.get(userHash);
  return cached?.accountKeyId === accountKeyId && cached.keyEpoch === keyEpoch
    ? { ...cached, key: cached.key.slice() }
    : null;
}

export function forgetAccountKey(userHash: string) {
  ACCOUNT_KEY_CACHE.get(userHash)?.key.fill(0);
  ACCOUNT_KEY_CACHE.delete(userHash);
}

/** AAD bytes are UTF-8 of JSON.stringify of a list of strings and safe integers. */
export function encodeAad(parts: (string | number)[]) {
  return JSON.stringify(parts);
}

export function accountKeyWrapAad(
  userHash: string,
  keyEpoch: number,
  accountKeyId: string,
  kind: 'recovery' | 'device',
  wrapId: string
) {
  return encodeAad(['pryv.account-key-wrap', 1, userHash, keyEpoch, accountKeyId, kind, wrapId]);
}

export function documentKeyAad(
  userHash: string,
  account: Pick<AccountKeyMaterial, 'keyEpoch' | 'accountKeyId'>,
  kind: 'chat' | 'history',
  docId: string,
  revision: number
) {
  return encodeAad(['pryv.document-key', 1, userHash, account.keyEpoch, account.accountKeyId, kind, docId, revision]);
}

export function chatFieldAad(
  chatId: string,
  messageId: string,
  role: string,
  field: 'content' | 'summary' | 'piiParameters'
) {
  return encodeAad(['pryv.chat-field', 1, chatId, messageId, role, field]);
}

export function historyTitleAad(chatId: string) {
  return encodeAad(['pryv.history-field', 1, chatId, 'title']);
}

// Both fields mean account format. One without the other fails the key match below.
export function isAccountFormatDocument(document: { keyEpoch?: unknown; accountKeyId?: unknown }) {
  return document.keyEpoch !== undefined || document.accountKeyId !== undefined;
}

/** The revision storage compares for conditional writes: a positive integer, else 0. */
export function storedRevision(document: { revision?: unknown } | null | undefined) {
  const revision = document?.revision;
  return typeof revision === 'number' && Number.isSafeInteger(revision) && revision > 0 ? revision : 0;
}

function walletKeyOf(keys: ChatStorageKeys) {
  if (keys instanceof Uint8Array) return keys;
  if (keys.walletWrapKey) return keys.walletWrapKey;
  throw new Error('This chat uses the retired wallet key format.');
}

function accountKeyFor(keys: ChatStorageKeys, document: { keyEpoch?: unknown; accountKeyId?: unknown }) {
  const account = keys instanceof Uint8Array ? null : keys.account;
  if (!account) {
    throw new Error('Unlock your account key to open this chat.');
  }
  if (account.accountKeyId !== document.accountKeyId || account.keyEpoch !== document.keyEpoch) {
    throw new Error('This chat uses a different account key.');
  }
  return { account, userHash: (keys as ChatKeyring).userHash };
}

function writesAccountFormat(keys: ChatStorageKeys): keys is ChatKeyring & { account: AccountKeyMaterial } {
  if (keys instanceof Uint8Array || keys.writeFormat !== 'account') return false;
  if (!keys.account) throw new Error('Unlock your account key to save chats.');
  return true;
}

function requireRevision(revision: unknown) {
  if (storedRevision({ revision }) !== revision) {
    throw new Error('Account-key documents need a positive integer revision.');
  }
  return revision as number;
}

function wrapKeyEnvelope(envelope: EncryptedValueEnvelope): WrappedChatKeyEnvelope {
  return { algorithm: envelope.algorithm, nonce: envelope.nonce, wrappedKey: envelope.ciphertext, aad: envelope.aad };
}

export function wrapDocumentKey(documentKey: Uint8Array, userWrapKey: Uint8Array): WrappedChatKeyEnvelope {
  ensureBytes(documentKey, 'encrypted chat document key', XCHACHA_KEY_BYTES);
  const envelope = encryptBytes(documentKey, userWrapKey, ENCRYPTED_CHAT_KEY_WRAP_AAD);
  return {
    algorithm: envelope.algorithm,
    nonce: envelope.nonce,
    wrappedKey: envelope.ciphertext,
    aad: envelope.aad,
  };
}

export function unwrapDocumentKey(encryption: WrappedChatKeyEnvelope, userWrapKey: Uint8Array) {
  const plaintext = decryptBytes(encryption, userWrapKey, ENCRYPTED_CHAT_KEY_WRAP_AAD);
  ensureBytes(plaintext, 'encrypted chat document key', XCHACHA_KEY_BYTES);
  return plaintext;
}

function encryptTextValue(plaintext: string, key: Uint8Array, aad: string) {
  return encryptBytes(textEncoder.encode(String(plaintext ?? '')), key, aad);
}

function decryptTextValue(envelope: EncryptedValueEnvelope, key: Uint8Array, aad: string) {
  return textDecoder.decode(decryptBytes(envelope, key, aad));
}

function encryptJsonValue(value: unknown, key: Uint8Array, aad: string) {
  return encryptBytes(textEncoder.encode(JSON.stringify(value ?? {}, null, 0)), key, aad);
}

function decryptJsonValue<T>(
  envelope: EncryptedValueEnvelope | undefined,
  key: Uint8Array,
  aad: string
) {
  if (!envelope) {
    return {} as T;
  }
  return JSON.parse(decryptTextValue(envelope, key, aad)) as T;
}

export function createPromptResultEncryption(): PromptResultEncryptionRequest {
  return {
    version: PROMPT_RESULT_ENCRYPTION_VERSION,
    algorithm: ENCRYPTED_CHAT_V2_ALGORITHM,
    key: bytesToBase64Url(randomBytes(XCHACHA_KEY_BYTES)),
  };
}

export function encryptPromptOutboxEnvelope(
  value: unknown,
  key: string,
  aad = PROMPT_OUTBOX_AAD
): EncryptedPromptResultEnvelope {
  return {
    version: PROMPT_RESULT_ENCRYPTION_VERSION,
    ...encryptJsonValue(value, base64UrlToBytes(key), aad),
  };
}

export function decryptPromptResultEnvelope<T>(
  envelope: EncryptedPromptResultEnvelope,
  key: string,
  expectedAad: string
): T {
  if (!envelope || (envelope.version !== undefined && envelope.version !== PROMPT_RESULT_ENCRYPTION_VERSION) || envelope.algorithm !== ENCRYPTED_CHAT_V2_ALGORITHM) {
    throw new Error('Unsupported encrypted prompt result envelope');
  }
  const plaintext = decryptBytes(envelope, base64UrlToBytes(key), expectedAad);
  return JSON.parse(textDecoder.decode(plaintext)) as T;
}

export function decryptPromptOutboxEnvelope<T>(
  envelope: EncryptedPromptResultEnvelope,
  key: string
): T {
  return decryptPromptResultEnvelope<T>(envelope, key, PROMPT_OUTBOX_AAD);
}

// Legacy documents share constant AADs. Account-format documents bind each field to its chat,
// message, role and name, and the document key to user, key, document and revision
// (docs/ACCOUNT_KEYS.md section 6).
export function encryptChatDocument(options: EncryptChatOptions): EncryptedChatDocumentV2 {
  const keys = options.userWrapKey;
  const random = options.random ?? randomBytes;
  const account = writesAccountFormat(keys) ? keys.account : null;
  const chatKey = options.chatKey ?? random(XCHACHA_KEY_BYTES);
  ensureBytes(chatKey, 'encrypted chat key', XCHACHA_KEY_BYTES);
  const piiParameters = options.piiParameters ?? {};
  const revision = Math.max(1, Number(options.revision || 1));
  const seal = (value: string, aad: string) =>
    account
      ? encryptBytes(textEncoder.encode(String(value ?? '')), chatKey, aad, random(XCHACHA_NONCE_BYTES))
      : encryptTextValue(value, chatKey, ENCRYPTED_CHAT_MESSAGE_AAD);
  const encryption = account
    ? wrapKeyEnvelope(
        encryptBytes(
          chatKey,
          account.key,
          documentKeyAad((keys as ChatKeyring).userHash, account, 'chat', options.chatId, revision),
          random(XCHACHA_NONCE_BYTES)
        )
      )
    : wrapDocumentKey(chatKey, walletKeyOf(keys));
  return {
    version: ENCRYPTED_CHAT_V2_VERSION,
    chatId: options.chatId,
    revision,
    createdAt: options.createdAt,
    updatedAt: options.updatedAt,
    parentChatId: options.parentChatId ?? null,
    branchedFromMessageId: options.branchedFromMessageId ?? null,
    ...(account ? { keyEpoch: account.keyEpoch, accountKeyId: account.accountKeyId } : {}),
    encryption,
    messages: options.messages.map((message) => ({
      id: message.id,
      role: message.role,
      createdAt: message.createdAt,
      content: seal(message.content, chatFieldAad(options.chatId, message.id, message.role, 'content')),
      ...(message.summary
        ? { summary: seal(message.summary, chatFieldAad(options.chatId, message.id, message.role, 'summary')) }
        : {}),
    })),
    piiParameters: account
      ? seal(JSON.stringify(piiParameters), chatFieldAad(options.chatId, '', '', 'piiParameters'))
      : encryptJsonValue(piiParameters, chatKey, ENCRYPTED_CHAT_MESSAGE_AAD),
  };
}

/** expectedChatId is the chat the caller asked for: storage cannot substitute another chat. */
export function decryptChatDocument(
  document: EncryptedChatDocumentV2,
  userWrapKey: ChatStorageKeys,
  expectedChatId: string,
): PlainChatDocumentV2 {
  if (!document || !isChatDocumentVersionV2(document.version) || !Array.isArray(document.messages)) {
    throw new Error('Unsupported encrypted chat document');
  }
  if (document.chatId !== expectedChatId) {
    throw new Error('This chat document belongs to another chat.');
  }
  let chatKey: Uint8Array;
  let aadFor: (messageId: string, role: string, field: 'content' | 'summary' | 'piiParameters') => string;
  if (isAccountFormatDocument(document)) {
    const { account, userHash } = accountKeyFor(userWrapKey, document);
    const aad = documentKeyAad(userHash, account, 'chat', document.chatId, requireRevision(document.revision));
    chatKey = decryptBytes(document.encryption, account.key, aad);
    aadFor = (messageId, role, field) => chatFieldAad(document.chatId, messageId, role, field);
  } else {
    chatKey = unwrapDocumentKey(document.encryption, walletKeyOf(userWrapKey));
    aadFor = () => ENCRYPTED_CHAT_MESSAGE_AAD;
  }
  ensureBytes(chatKey, 'encrypted chat document key', XCHACHA_KEY_BYTES);
  return {
    chatId: document.chatId,
    revision: Math.max(1, Number(document.revision || 1)),
    createdAt: Number(document.createdAt || Date.now()),
    updatedAt: Number(document.updatedAt || document.createdAt || Date.now()),
    parentChatId: document.parentChatId ?? null,
    branchedFromMessageId: document.branchedFromMessageId ?? null,
    messages: document.messages.map((message) => ({
      id: String(message.id),
      role: String(message.role),
      createdAt: Number(message.createdAt || Date.now()),
      content: decryptTextValue(message.content, chatKey, aadFor(String(message.id), String(message.role), 'content')),
      ...(message.summary
        ? { summary: decryptTextValue(message.summary, chatKey, aadFor(String(message.id), String(message.role), 'summary')) }
        : {}),
    })),
    piiParameters: decryptJsonValue<Record<string, string>>(document.piiParameters, chatKey, aadFor('', '', 'piiParameters')),
  };
}

export function encryptChatHistoryDocument(
  options: EncryptChatHistoryOptions,
): EncryptedChatHistoryDocumentV2 {
  const keys = options.userWrapKey;
  const random = options.random ?? randomBytes;
  const account = writesAccountFormat(keys) ? keys.account : null;
  const historyKey = options.historyKey ?? random(XCHACHA_KEY_BYTES);
  ensureBytes(historyKey, 'encrypted chat history key', XCHACHA_KEY_BYTES);
  const revision = Math.max(1, Number(options.revision || 1));
  return {
    version: ENCRYPTED_CHAT_V2_VERSION,
    revision,
    createdAt: options.createdAt,
    updatedAt: options.updatedAt,
    ...(account ? { keyEpoch: account.keyEpoch, accountKeyId: account.accountKeyId } : {}),
    encryption: account
      ? wrapKeyEnvelope(
          encryptBytes(
            historyKey,
            account.key,
            documentKeyAad((keys as ChatKeyring).userHash, account, 'history', '', revision),
            random(XCHACHA_NONCE_BYTES)
          )
        )
      : wrapDocumentKey(historyKey, walletKeyOf(keys)),
    items: options.items.map((item) => ({
      id: item.id,
      createdAt: item.createdAt,
      updatedAt: item.updatedAt,
      parentChatId: item.parentChatId ?? null,
      branchedFromMessageId: item.branchedFromMessageId ?? null,
      isPinned: Boolean(item.isPinned),
      pinnedAt: item.isPinned ? item.pinnedAt ?? null : null,
      title: account
        ? encryptBytes(textEncoder.encode(String(item.title ?? '')), historyKey, historyTitleAad(item.id), random(XCHACHA_NONCE_BYTES))
        : encryptTextValue(item.title, historyKey, ENCRYPTED_CHAT_HISTORY_AAD),
    })),
  };
}

export function decryptChatHistoryDocument(
  document: EncryptedChatHistoryDocumentV2,
  userWrapKey: ChatStorageKeys,
): PlainChatHistoryDocumentV2 {
  if (!document || !isChatDocumentVersionV2(document.version) || !Array.isArray(document.items)) {
    throw new Error('Unsupported encrypted history document');
  }
  let historyKey: Uint8Array;
  let titleAad: (chatId: string) => string;
  if (isAccountFormatDocument(document)) {
    const { account, userHash } = accountKeyFor(userWrapKey, document);
    const aad = documentKeyAad(userHash, account, 'history', '', requireRevision(document.revision));
    historyKey = decryptBytes(document.encryption, account.key, aad);
    titleAad = historyTitleAad;
  } else {
    historyKey = unwrapDocumentKey(document.encryption, walletKeyOf(userWrapKey));
    titleAad = () => ENCRYPTED_CHAT_HISTORY_AAD;
  }
  ensureBytes(historyKey, 'encrypted chat history key', XCHACHA_KEY_BYTES);
  return {
    revision: Math.max(1, Number(document.revision || 1)),
    createdAt: Number(document.createdAt || Date.now()),
    updatedAt: Number(document.updatedAt || document.createdAt || Date.now()),
    items: document.items.map((item) => ({
      id: String(item.id),
      createdAt: Number(item.createdAt || Date.now()),
      updatedAt: Number(item.updatedAt || item.createdAt || Date.now()),
      parentChatId: item.parentChatId ?? null,
      branchedFromMessageId: item.branchedFromMessageId ?? null,
      isPinned: Boolean(item.isPinned),
      pinnedAt: item.isPinned ? item.pinnedAt ?? null : null,
      title: decryptTextValue(item.title, historyKey, titleAad(String(item.id))),
    })),
  };
}

export function mergeChatPiiParameters(messages: { metadata?: Record<string, any> }[]) {
  return messages.reduce<Record<string, string>>((acc, message) => {
    const params = message?.metadata?.piiParameters;
    if (!params || typeof params !== 'object' || Array.isArray(params)) {
      return acc;
    }
    Object.entries(params).forEach(([key, value]) => {
      if (typeof value === 'string' && value.length > 0) {
        acc[key] = value;
      }
    });
    return acc;
  }, {});
}

export function createHistoryTitleFromMessages(messages: { role?: string; content?: string }[]) {
  const firstUserMessage = messages.find(
    (message) => message.role === 'user' && String(message.content || '').trim()
  );
  const trimmed = String(firstUserMessage?.content || '').trim();
  if (!trimmed) {
    return 'New Chat';
  }
  return trimmed.length > 80 ? `${trimmed.slice(0, 77)}...` : trimmed;
}

export function computeNextRevision(currentRevision?: number | null) {
  return Math.max(1, Number(currentRevision || 0) + 1);
}

export function serializeWrapKey(value: Uint8Array) {
  return bytesToHex(value);
}
