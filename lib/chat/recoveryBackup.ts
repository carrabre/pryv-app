import { Buffer } from 'buffer';
import { gcm } from '@noble/ciphers/aes';
import { xchacha20poly1305 } from '@noble/ciphers/chacha';
import { bytesToHex, hexToBytes, randomBytes, utf8ToBytes } from '@noble/hashes/utils';
import {
  decryptChatDocument, decryptChatHistoryDocument, type ChatStorageKeys,
  type EncryptedChatDocumentV2, type EncryptedChatHistoryDocumentV2,
  type PlainChatDocumentV2, type PlainChatHistoryDocumentV2,
} from './encryptedV2';

const SUITE = 'xchacha20poly1305';
type Header = { version: number; suite: string; account: string; epoch: number; generation: string };
type Sealed = { nonce: string; ciphertext: string };
type Descriptor = { kind: 'history' | 'chat'; id: string; revision: number; sourceCid: string; key: string };
type Archive = Header & { recovery: Sealed; index: Sealed; documents: Sealed[] };
export type RecoveredArchive = { restoreCode?: string; account: string; history: PlainChatHistoryDocumentV2; chats: PlainChatDocumentV2[] };
export type IndexedExport = {
  version: number; encrypted: boolean; format: string; userId?: string;
  history?: unknown; chats: unknown[]; missingChatIds?: string[];
};

function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function encode(bytes: Uint8Array) {
  return Buffer.from(bytes).toString('base64').replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
}

function decode(value: string) {
  check(typeof value === 'string', 'Invalid archive encoding.');
  const bytes = Buffer.from(value.replace(/-/g, '+').replace(/_/g, '/'), 'base64');
  check(encode(bytes) === value, 'Invalid archive encoding.');
  return new Uint8Array(bytes);
}

function aad(h: Header, purpose: string, d?: Descriptor) {
  const fields: (string | number)[] = ['pryv.archive', 3, SUITE, h.account, h.generation, h.epoch, purpose];
  if (d) fields.push(d.kind, d.id, d.revision);
  return utf8ToBytes(JSON.stringify(fields));
}

function seal(bytes: Uint8Array, key: Uint8Array, context: Uint8Array): Sealed {
  const nonce = randomBytes(24);
  return { nonce: encode(nonce), ciphertext: encode(xchacha20poly1305(key, nonce, context).encrypt(bytes)) };
}

function open(box: Sealed, key: Uint8Array, context: Uint8Array) {
  return xchacha20poly1305(key, decode(box.nonce), context).decrypt(decode(box.ciphertext));
}

function uniqueIds(entries: { id: string }[]) {
  check(Array.isArray(entries), 'Invalid archive inventory.');
  const ids = new Set<string>();
  for (const item of entries) {
    check(typeof item?.id === 'string' && item.id && !ids.has(item.id), 'Invalid or duplicate archive ID.');
    ids.add(item.id);
  }
  return ids;
}

function verifyContents(snapshot: RecoveredArchive) {
  check(typeof snapshot.account === 'string' && snapshot.account.length && Array.isArray(snapshot.chats),
    'Invalid archive account or chat list.');
  const ids = uniqueIds(snapshot.history.items);
  check(snapshot.history.items.every((item) => typeof item.title === 'string'), 'Invalid archive title.');
  for (const chat of snapshot.chats) {
    check(ids.delete(chat.chatId), 'Unexpected archive document.');
    uniqueIds(chat.messages);
    check(chat.messages.every((message) => typeof message.role === 'string' && typeof message.content === 'string'),
      'Invalid archive message.');
  }
  check(!ids.size, 'Incomplete archive inventory.');
  return snapshot;
}

function json(bytes: Uint8Array) {
  return JSON.parse(Buffer.from(bytes).toString('utf8'));
}

export function restoreV3(archive: Archive, account: string, recovery: Uint8Array): RecoveredArchive {
  check(archive.version === 3 && archive.suite === SUITE && archive.epoch === 1, 'Unsupported archive format.');
  check(/^[0-9a-f]{64}$/.test(account) && archive.account === account &&
    /^[0-9a-f]{32}$/.test(archive.generation), 'Invalid archive account or generation.');
  const root = open(archive.recovery, recovery, aad(archive, 'recovery-root'));
  try {
    const descriptors: Descriptor[] = json(open(archive.index, root, aad(archive, 'document-index')));
    check(Array.isArray(descriptors) && descriptors.length && Array.isArray(archive.documents) &&
      descriptors.length === archive.documents.length, 'Incomplete archive.');
    const bodies = descriptors.map((d, i) => {
      check(d.kind === (i === 0 ? 'history' : 'chat') && d.id &&
        Number.isSafeInteger(d.revision) && d.revision >= 0 && typeof d.sourceCid === 'string' && d.sourceCid,
        'Invalid archive descriptor.');
      const key = decode(d.key);
      try {
        const body = json(open(archive.documents[i], key, aad(archive, 'document', d)));
        check(body.revision === d.revision && d.id === (i === 0 ? 'history' : body.chatId), 'Archive identity mismatch.');
        return body;
      } finally {
        key.fill(0);
      }
    });
    const [history, ...chats] = bodies;
    return verifyContents({ account, history, chats });
  } finally {
    root.fill(0);
  }
}

// `wrapKey` reads both storage formats: a device wrap key or an account-key keyring.
export function createOfflineBackup(source: IndexedExport, account: string, wrapKey: ChatStorageKeys) {
  check(source.version === 1 && source.encrypted === true && source.format === 'pryv.indexed_encrypted_chat_export.v1' &&
    source.userId === account && /^[0-9a-f]{64}$/.test(account) && Array.isArray(source.missingChatIds) &&
    !source.missingChatIds.length && Array.isArray(source.chats), 'A complete indexed export for this account is required.');
  const header: Header = { version: 3, suite: SUITE, account, generation: bytesToHex(randomBytes(16)), epoch: 1 };
  const recovery = randomBytes(32);
  const root = randomBytes(32);
  const descriptors: Descriptor[] = [];
  const documents: Sealed[] = [];
  function add(kind: Descriptor['kind'], id: string, cid: string, body: PlainChatDocumentV2 | PlainChatHistoryDocumentV2) {
    check(typeof cid === 'string' && cid && Number.isSafeInteger(body.revision), 'Missing archive source reference.');
    const key = randomBytes(32);
    try {
      const d = { kind, id, revision: body.revision, sourceCid: cid, key: encode(key) };
      descriptors.push(d);
      const bytes = utf8ToBytes(JSON.stringify(body, (_name, value) => {
        if (value && typeof value === 'object' && 'nonce' in value &&
            ('ciphertext' in value || 'wrappedKey' in value || 'wrapped_key' in value)) {
          throw new Error('Unsupported encrypted field in the source archive.');
        }
        return value;
      }));
      try {
        documents.push(seal(bytes, key, aad(header, 'document', d)));
      } finally {
        bytes.fill(0);
      }
    } finally {
      key.fill(0);
    }
  }
  try {
    const historyRef = source.history as { document: EncryptedChatHistoryDocumentV2; cid: string };
    const decryptedHistory = decryptChatHistoryDocument(historyRef.document, wrapKey);
    const {
      encryption: _historyKey, version: _historyVersion, keyEpoch: _historyKeyEpoch, accountKeyId: _historyKeyId,
      ...sourceHistory
    } = historyRef.document;
    const history = { ...sourceHistory, items: sourceHistory.items.map((item, i) => ({
      ...item, title: decryptedHistory.items[i].title,
    })) };
    add('history', 'history', historyRef.cid, history);
    const ids = uniqueIds(history.items);
    for (const entry of source.chats) {
      const { chatId, document, cid } = entry as { chatId: string; document: EncryptedChatDocumentV2; cid: string };
      check(document.chatId === chatId && ids.delete(chatId), 'Unexpected source chat.');
      const decryptedChat = decryptChatDocument(document, wrapKey, chatId);
      const {
        encryption: _chatKey, version: _chatVersion, keyEpoch: _chatKeyEpoch, accountKeyId: _chatKeyId, ...sourceChat
      } = document;
      const chat = { ...sourceChat, piiParameters: decryptedChat.piiParameters,
        messages: sourceChat.messages.map((message, i) => {
          const { summary: encryptedSummary, ...record } = message;
          const decoded = decryptedChat.messages[i];
          return { ...record, content: decoded.content, ...(encryptedSummary == null ? {} : { summary: decoded.summary }) };
        }) };
      uniqueIds(chat.messages);
      add('chat', chatId, cid, chat);
    }
    check(!ids.size, 'Incomplete indexed export.');
    const archive = { ...header, recovery: seal(root, recovery, aad(header, 'recovery-root')),
      index: seal(utf8ToBytes(JSON.stringify(descriptors)), root, aad(header, 'document-index')), documents };
    // Round-trip the serialized file and displayed key through the same reader
    // that a recovering user runs on a new device.
    const token = JSON.stringify(archive);
    const recoveryKey = bytesToHex(recovery);
    check(openOfflineBackup(token, recoveryKey).account === account, 'Recovery account mismatch.');
    return { token, recoveryKey };
  } finally {
    recovery.fill(0);
    root.fill(0);
  }
}

// Also reads the web client's offline Compact JWE profile (RFC 7516).
export function openOfflineBackup(file: string, recoveryKey: string): RecoveredArchive {
  const input = recoveryKey.trim();
  check(/^[a-f0-9]{64}$/i.test(input) || /^[A-Za-z0-9_-]{43}$/.test(input), 'Invalid recovery key.');
  const key = input.length === 64 ? hexToBytes(input) : decode(input);
  try {
    const text = file.trim();
    if (text.startsWith('{')) {
      const archive: Archive = JSON.parse(text);
      return restoreV3(archive, archive.account, key);
    }
    const parts = text.split('.');
    const [header, wrapped, nonce, ciphertext, tag] = parts;
    check(parts.length === 5 && wrapped === '', 'Unsupported backup.');
    const meta = json(decode(header));
    check(meta.typ === 'pryv-chat-backup-v1' && meta.alg === 'dir' && meta.enc === 'A256GCM' &&
      Object.keys(meta).length === 3, 'Unsupported backup header.');
    const iv = decode(nonce);
    const authTag = decode(tag);
    check(iv.length === 12 && authTag.length === 16, 'Invalid backup parameters.');
    const plain = gcm(key, iv, utf8ToBytes(header)).decrypt(Buffer.concat([decode(ciphertext), authTag]));
    try {
      const { accountId, history, chats, restoreCode } = json(plain);
      if (restoreCode !== undefined) {
        check(typeof restoreCode === 'string' && /^[a-f0-9]{16}$/.test(restoreCode), 'Invalid restore code.');
      }
      return verifyContents({ account: accountId, history, chats, ...(restoreCode ? { restoreCode } : {}) });
    } finally {
      plain.fill(0);
    }
  } finally {
    key.fill(0);
  }
}
