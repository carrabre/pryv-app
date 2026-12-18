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
export const ENCRYPTED_CHAT_WRAP_INFO = 'pryv/chat-wrap/v1';
export const ENCRYPTED_CHAT_WRAP_SALT = 'pryv-chat-wrap-salt-v1';
export const ENCRYPTED_CHAT_KEY_WRAP_AAD = 'pryv/chat-key-wrap/v1';
export const ENCRYPTED_CHAT_MESSAGE_AAD = 'pryv/chat-message/v1';
export const ENCRYPTED_CHAT_HISTORY_AAD = 'pryv/chat-history/v1';
export const ENCRYPTED_CHAT_KEY_MESSAGE_PREFIX = 'Pryv encrypted chat key v1';
export const PROMPT_RESULT_ENCRYPTION_VERSION = 1;
export const PROMPT_RESULT_AAD_PREFIX = 'pryv/prompt-result/v1';
export const PROMPT_OUTBOX_AAD = 'pryv/prompt-outbox/v1';

const XCHACHA_KEY_BYTES = 32;
const XCHACHA_NONCE_BYTES = 24;
const WRAP_KEY_CACHE = new Map<string, Uint8Array>();
const WRAP_KEY_PROMISE_CACHE = new Map<string, Promise<Uint8Array>>();
const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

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
  signMessage: (message: string) => Promise<string>;
};

type EncryptChatOptions = Omit<PlainChatDocumentV2, 'piiParameters'> & {
  piiParameters?: Record<string, string>;
  chatKey?: Uint8Array;
  userWrapKey: Uint8Array;
};

type EncryptChatHistoryOptions = PlainChatHistoryDocumentV2 & {
  historyKey?: Uint8Array;
  userWrapKey: Uint8Array;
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

export function buildEncryptedChatKeyMessage(walletAddress: string, userHash: string) {
  const normalizedWallet = normalizeWalletAddress(walletAddress);
  return `${ENCRYPTED_CHAT_KEY_MESSAGE_PREFIX}\nwallet=${normalizedWallet}\nuserHash=${String(userHash || '').trim()}`;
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

function normalizeSignatureHex(signature: string) {
  const trimmed = String(signature || '').trim();
  const normalized = trimmed.replace(/^0x/i, '');
  if (!normalized) {
    throw new Error('Missing wallet signature for encrypted chat key derivation');
  }
  if (normalized.length % 2 !== 0) {
    throw new Error('Encrypted chat key signature must be even-length hex');
  }
  if (!/^[0-9a-fA-F]+$/.test(normalized)) {
    throw new Error('Encrypted chat key signature must contain only hex characters');
  }
  return normalized;
}

function encryptBytes(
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

function decryptBytes(
  envelope: EncryptedValueEnvelope | WrappedChatKeyEnvelope,
  cipherInput: Uint8Array,
  expectedAad: string,
) {
  ensureNonZeroKey(cipherInput, 'XChaCha20-Poly1305 input material');
  if (!envelope || typeof envelope !== 'object') {
    throw new Error('Malformed encrypted envelope');
  }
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

export function deriveUserWrapKeyFromSignature(signature: string) {
  const signatureBytes = hexToBytes(normalizeSignatureHex(signature));
  if (signatureBytes.length !== 65) {
    throw new Error('Encrypted chat key signature must be 65 bytes');
  }
  return hkdf(
    sha256,
    signatureBytes,
    utf8ToBytes(ENCRYPTED_CHAT_WRAP_SALT),
    utf8ToBytes(ENCRYPTED_CHAT_WRAP_INFO),
    XCHACHA_KEY_BYTES,
  );
}

export async function getUserWrapKey(options: WrapKeyOptions) {
  const normalizedWallet = normalizeWalletAddress(options.walletAddress);
  const userHash = String(options.userHash || '').trim();
  if (!normalizedWallet || !userHash) {
    throw new Error('walletAddress and userHash are required for encrypted chat key derivation');
  }

  const cacheKey = `${normalizedWallet}:${userHash}`;
  const existing = WRAP_KEY_CACHE.get(cacheKey);
  if (existing) {
    return existing;
  }

  const inFlight = WRAP_KEY_PROMISE_CACHE.get(cacheKey);
  if (inFlight) {
    return inFlight;
  }

  const promise: Promise<Uint8Array> = Promise.resolve().then(async () => {
    const signature = await options.signMessage(buildEncryptedChatKeyMessage(normalizedWallet, userHash));
    if (WRAP_KEY_PROMISE_CACHE.get(cacheKey) !== promise) throw new Error('Wallet session changed.');
    const wrapKey = deriveUserWrapKeyFromSignature(signature);
    WRAP_KEY_CACHE.set(cacheKey, wrapKey);
    return wrapKey;
  }).finally(() => {
    if (WRAP_KEY_PROMISE_CACHE.get(cacheKey) === promise) WRAP_KEY_PROMISE_CACHE.delete(cacheKey);
  });

  WRAP_KEY_PROMISE_CACHE.set(cacheKey, promise);
  return promise;
}

export function clearUserWrapKeyCache(walletAddress?: string | null, userHash?: string | null) {
  const normalizedWallet = normalizeWalletAddress(walletAddress);
  const normalizedUserHash = String(userHash || '').trim();
  if (!normalizedWallet || !normalizedUserHash) {
    WRAP_KEY_CACHE.clear();
    WRAP_KEY_PROMISE_CACHE.clear();
    return;
  }

  const cacheKey = `${normalizedWallet}:${normalizedUserHash}`;
  WRAP_KEY_CACHE.delete(cacheKey);
  WRAP_KEY_PROMISE_CACHE.delete(cacheKey);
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

export function encryptChatDocument(options: EncryptChatOptions): EncryptedChatDocumentV2 {
  const chatKey = options.chatKey ?? randomBytes(XCHACHA_KEY_BYTES);
  ensureBytes(chatKey, 'encrypted chat key', XCHACHA_KEY_BYTES);
  const piiParameters = options.piiParameters ?? {};
  return {
    version: ENCRYPTED_CHAT_V2_VERSION,
    chatId: options.chatId,
    revision: Math.max(1, Number(options.revision || 1)),
    createdAt: options.createdAt,
    updatedAt: options.updatedAt,
    parentChatId: options.parentChatId ?? null,
    branchedFromMessageId: options.branchedFromMessageId ?? null,
    encryption: wrapDocumentKey(chatKey, options.userWrapKey),
    messages: options.messages.map((message) => ({
      id: message.id,
      role: message.role,
      createdAt: message.createdAt,
      content: encryptTextValue(message.content, chatKey, ENCRYPTED_CHAT_MESSAGE_AAD),
      ...(message.summary
        ? { summary: encryptTextValue(message.summary, chatKey, ENCRYPTED_CHAT_MESSAGE_AAD) }
        : {}),
    })),
    piiParameters: encryptJsonValue(piiParameters, chatKey, ENCRYPTED_CHAT_MESSAGE_AAD),
  };
}

export function decryptChatDocument(
  document: EncryptedChatDocumentV2,
  userWrapKey: Uint8Array,
): PlainChatDocumentV2 {
  if (!document || !isChatDocumentVersionV2(document.version) || !Array.isArray(document.messages)) {
    throw new Error('Unsupported encrypted chat document');
  }
  const chatKey = unwrapDocumentKey(document.encryption, userWrapKey);
  return {
    chatId: document.chatId,
    revision: Math.max(1, Number(document.revision || 1)),
    createdAt: Number(document.createdAt || Date.now()),
    updatedAt: Number(document.updatedAt || document.createdAt || Date.now()),
    parentChatId: document.parentChatId ?? null,
    branchedFromMessageId: document.branchedFromMessageId ?? null,
    messages: Array.isArray(document.messages)
      ? document.messages.map((message) => ({
          id: String(message.id),
          role: String(message.role),
          createdAt: Number(message.createdAt || Date.now()),
          content: decryptTextValue(message.content, chatKey, ENCRYPTED_CHAT_MESSAGE_AAD),
          ...(message.summary
            ? {
                summary: decryptTextValue(
                  message.summary,
                  chatKey,
                  ENCRYPTED_CHAT_MESSAGE_AAD
                ),
              }
            : {}),
        }))
      : [],
    piiParameters: decryptJsonValue<Record<string, string>>(
      document.piiParameters,
      chatKey,
      ENCRYPTED_CHAT_MESSAGE_AAD
    ),
  };
}

export function encryptChatHistoryDocument(
  options: EncryptChatHistoryOptions,
): EncryptedChatHistoryDocumentV2 {
  const historyKey = options.historyKey ?? randomBytes(XCHACHA_KEY_BYTES);
  ensureBytes(historyKey, 'encrypted chat history key', XCHACHA_KEY_BYTES);
  return {
    version: ENCRYPTED_CHAT_V2_VERSION,
    revision: Math.max(1, Number(options.revision || 1)),
    createdAt: options.createdAt,
    updatedAt: options.updatedAt,
    encryption: wrapDocumentKey(historyKey, options.userWrapKey),
    items: options.items.map((item) => ({
      id: item.id,
      createdAt: item.createdAt,
      updatedAt: item.updatedAt,
      parentChatId: item.parentChatId ?? null,
      branchedFromMessageId: item.branchedFromMessageId ?? null,
      isPinned: Boolean(item.isPinned),
      pinnedAt: item.isPinned ? item.pinnedAt ?? null : null,
      title: encryptTextValue(item.title, historyKey, ENCRYPTED_CHAT_HISTORY_AAD),
    })),
  };
}

export function decryptChatHistoryDocument(
  document: EncryptedChatHistoryDocumentV2,
  userWrapKey: Uint8Array,
): PlainChatHistoryDocumentV2 {
  if (!document || !isChatDocumentVersionV2(document.version) || !Array.isArray(document.items)) {
    throw new Error('Unsupported encrypted history document');
  }
  const historyKey = unwrapDocumentKey(document.encryption, userWrapKey);
  return {
    revision: Math.max(1, Number(document.revision || 1)),
    createdAt: Number(document.createdAt || Date.now()),
    updatedAt: Number(document.updatedAt || document.createdAt || Date.now()),
    items: Array.isArray(document.items)
      ? document.items.map((item) => ({
          id: String(item.id),
          createdAt: Number(item.createdAt || Date.now()),
          updatedAt: Number(item.updatedAt || item.createdAt || Date.now()),
          parentChatId: item.parentChatId ?? null,
          branchedFromMessageId: item.branchedFromMessageId ?? null,
          isPinned: Boolean(item.isPinned),
          pinnedAt: item.isPinned ? item.pinnedAt ?? null : null,
          title: decryptTextValue(item.title, historyKey, ENCRYPTED_CHAT_HISTORY_AAD),
        }))
      : [],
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
