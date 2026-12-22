import type { StorageTransport } from './accountKeys';
import {
  createHistoryTitleFromMessages,
  decryptChatDocument,
  decryptChatHistoryDocument,
  encryptChatDocument,
  encryptChatHistoryDocument,
  mergeChatMessagesById,
  storedRevision,
  type ChatKeyring,
  type PlainChatDocumentV2,
  type PlainChatHistoryDocumentV2,
  type PlainChatMessage,
  type RandomSource,
} from './encryptedV2';

// Port of pryv-chat-ui lib/chat/plaintext-upgrade.ts. Spec: docs/ACCOUNT_KEYS.md section 11 there.
// Chats saved before encrypted chat V2 are plaintext on the server. One pass copies them into
// encrypted chats, or adds what a copy lacks. Every write is conditional and read back, and an
// original is deleted only by a pass that compared it with its stored copy, so a pass may stop
// anywhere and the next one continues. No React Native dependencies.

// The TEE's workers each cache a plaintext chat for up to 30 seconds. Originals are deleted only
// this long after the account became encrypted-only, when no cached copy can hide a later turn.
export const PLAINTEXT_SETTLE_MS = 60_000;
const MAX_ATTEMPTS = 4;

type PlainChatHistoryItemV2 = PlainChatHistoryDocumentV2['items'][number];

/** What earlier passes of this app run learned. Keep one per account and give it to every pass. */
export type PlaintextUpgradeMemory = {
  /** The messages of each original when its copy was last verified. */
  verified: Map<string, Set<string>>;
  /** What the last pass found empty: listed chats without messages, or LIST for the list itself. */
  empty: Set<string>;
  /** Encrypted chats that have no original. An encrypted-only account gets no new one. */
  encryptedOnly: Set<string>;
};
const LIST = 'list';

export function createPlaintextUpgradeMemory(): PlaintextUpgradeMemory {
  return { verified: new Map(), empty: new Set(), encryptedOnly: new Set() };
}

type Pass = {
  transport: StorageTransport;
  keyring: ChatKeyring;
  memory: PlaintextUpgradeMemory;
  /** The account still saves plaintext chats: this pass turns on encrypted ones. */
  activate: boolean;
  random?: RandomSource;
  /** Called before every write: throws once the user signed out or deleted the chats. */
  beforeWrite?: (chatId?: string) => void;
};

const UNREADABLE = 'One of your older chats could not be read, so nothing was deleted. Pryv will try again.';

type ListedChat = { id: string; title?: string; updatedAt?: number };

/**
 * One older chat, or the list itself, stops the upgrade in every pass. Says which one, and what the
 * user can do: only they can decide about a chat that Pryv cannot copy.
 */
export class UnreadableOlderChatError extends Error {
  constructor(chat: ListedChat | null, activate: boolean) {
    const changed = chat?.updatedAt ? ` (${new Date(chat.updatedAt).toLocaleDateString()})` : '';
    const name = chat?.title ? `“${chat.title}”${changed}` : `with the id ${chat?.id}`;
    super(
      `${chat ? `Your older chat ${name}` : 'Your list of older chats'} could not be read, so ${
        activate ? 'your older chats have not moved to encrypted storage and new answers are not saved yet' : 'it has not moved to encrypted storage'
      }. Nothing was deleted, and Pryv keeps trying. If this message stays, ${
        // Encrypted accounts do not list a chat that has no encrypted copy.
        chat && activate ? 'delete that chat or ' : ''
      }contact support.`
    );
    this.name = 'UnreadableOlderChatError';
  }
}

const codeOf = (error: unknown) => (error as { code?: unknown } | null)?.code;
const ignoreConflict = (error: unknown) => {
  if (codeOf(error) !== 'REVISION_CONFLICT') throw error;
};
const messageKey = ({ id, role, content, summary }: PlainChatMessage) => JSON.stringify([id, role, content, summary ?? '']);

/** Milliseconds, from milliseconds, seconds or a date. */
function timestamp(value: unknown, fallback: number) {
  if (typeof value === 'string' && value.trim() && Number.isNaN(Number(value))) return Date.parse(value) || fallback;
  const time = Number(value);
  if (!(time > 0)) return fallback;
  return time >= 1e12 ? time : time * 1000;
}

/** Strict: a message that cannot be copied exactly makes the whole chat unreadable, not shorter. */
export function parsePlaintextChat(raw: unknown, chatId: string): PlainChatDocumentV2 {
  const chat = raw as Record<string, any> | null;
  const labels = chat?.piiParameters ?? chat?.pii_parameters ?? {};
  if (
    !Array.isArray(chat?.messages) ||
    chat.messages.some(
      (message: any) => !message?.id || !message.role || typeof message.role !== 'string' || typeof message.content !== 'string'
    ) ||
    new Set(chat.messages.map((message: any) => String(message.id))).size !== chat.messages.length ||
    typeof labels !== 'object' ||
    Array.isArray(labels)
  ) {
    throw new Error(UNREADABLE);
  }
  const createdAt = timestamp(chat.createdAt ?? chat.created_at, Date.now());
  const text = (value: unknown) => (typeof value === 'string' ? value : null);
  return {
    chatId,
    revision: 1,
    createdAt,
    updatedAt: timestamp(chat.updatedAt ?? chat.updated_at, createdAt),
    parentChatId: text(chat.parentChatId ?? chat.parent_chat_id),
    branchedFromMessageId: text(chat.branchedFromMessageId ?? chat.branched_from_message_id),
    messages: chat.messages.map((message: any) => ({
      id: String(message.id),
      role: message.role,
      createdAt: timestamp(message.createdAt ?? message.created_at, createdAt),
      content: message.content,
      ...(text(message.summary)?.trim() ? { summary: message.summary } : {}),
    })),
    piiParameters: labels as Record<string, string>,
  };
}

/** The entries of the plaintext list, or null when one of them cannot be read. */
function parsePlaintextList(raw: unknown) {
  if (!Array.isArray(raw) || raw.some((chat) => typeof chat?.id !== 'string' || !chat.id)) return null;
  if (new Set(raw.map((chat) => chat.id)).size !== raw.length) return null;
  return raw.map((chat: Record<string, any>) => {
    const isPinned = Boolean(chat.isPinned ?? chat.is_pinned);
    return {
      id: chat.id as string,
      title: typeof chat.title === 'string' ? chat.title : '',
      updatedAt: timestamp(chat.updatedAt ?? chat.updated_at ?? chat.createdAt ?? chat.created_at, 0),
      isPinned,
      pinnedAt: isPinned ? timestamp(chat.pinnedAt ?? chat.pinned_at, 0) || null : null,
    };
  });
}

async function readOriginal(chat: ListedChat, { transport, activate }: Pass) {
  const raw = await transport.getPlaintextChat(chat.id).catch((error) => {
    // The server answered, but storage did not return this chat. Anything else is not about it.
    if (Number(error?.status) >= 500) throw new UnreadableOlderChatError(chat, activate);
    throw error;
  });
  try {
    return parsePlaintextChat(raw, chat.id);
  } catch {
    throw new UnreadableOlderChatError(chat, activate);
  }
}

/** Returns the original once its stored copy holds all of it, or null when none is stored. */
async function copyChat(chat: ListedChat, pass: Pass): Promise<PlainChatDocumentV2 | null> {
  const { transport, keyring, memory, random } = pass;
  const chatId = chat.id;
  const original = await readOriginal(chat, pass);
  if (!original.messages.length) return null;
  for (let attempt = 1; ; attempt += 1) {
    const stored = await transport.getChat(chatId);
    const copy = stored && decryptChatDocument(stored, keyring, chatId);
    const present = new Set(copy?.messages.map(messageKey));
    // A message verified earlier and gone from the copy was removed in the encrypted chat.
    const removed = copy ? memory.verified.get(chatId) : undefined;
    const missing = original.messages.filter((message) => !present.has(messageKey(message)) && !removed?.has(messageKey(message)));
    const labelMissing = Object.entries(original.piiParameters).some(([label, value]) => copy?.piiParameters[label] !== value);
    if (copy && !missing.length && !labelMissing) {
      memory.verified.set(chatId, new Set(original.messages.map(messageKey)));
      return original;
    }
    if (attempt >= MAX_ATTEMPTS) throw new Error(UNREADABLE);
    pass.beforeWrite?.(chatId);
    const revision = storedRevision(stored);
    const next = {
      ...(copy ?? original),
      revision: revision + 1,
      updatedAt: Math.max(copy?.updatedAt ?? 0, original.updatedAt),
      messages: copy ? mergeChatMessagesById(copy.messages, missing) : original.messages,
      piiParameters: { ...original.piiParameters, ...copy?.piiParameters },
    };
    await transport.putChat(chatId, encryptChatDocument({ ...next, userWrapKey: keyring, random }), revision).catch(ignoreConflict);
  }
}

/** Adds chats to the encrypted history, and reads it back. */
async function listChats(items: PlainChatHistoryItemV2[], pass: Pass) {
  if (!items.length) return;
  const { transport, keyring, random } = pass;
  for (let attempt = 1; ; attempt += 1) {
    const stored = await transport.getHistory();
    const now = Date.now();
    const history: PlainChatHistoryDocumentV2 = stored
      ? decryptChatHistoryDocument(stored, keyring)
      : { revision: 0, createdAt: items[0].createdAt, updatedAt: now, items: [] };
    const listed = new Set(history.items.map((item) => item.id));
    const added = items.filter((item) => !listed.has(item.id));
    if (!added.length) return;
    if (attempt >= MAX_ATTEMPTS) throw new Error('Your older chats could not be added to your chat list. Pryv will try again.');
    pass.beforeWrite?.();
    const revision = storedRevision(stored);
    await transport
      .putHistory(
        encryptChatHistoryDocument({ ...history, revision: revision + 1, updatedAt: now, items: [...history.items, ...added], userWrapKey: keyring, random }),
        revision
      )
      .catch(ignoreConflict);
  }
}

/** Copies every listed chat, or only those changed since an earlier list. */
async function copyListedChats(pass: Pass, since?: ReadonlyMap<string, number>) {
  // An entry this client cannot read would be deleted without having been copied.
  const items = parsePlaintextList(await pass.transport.listPlaintextChats());
  if (!items) throw new UnreadableOlderChatError(null, pass.activate);
  const copied: PlainChatHistoryItemV2[] = [];
  const empty = new Set<string>(items.length ? [] : [LIST]);
  for (const item of items) {
    if (since?.get(item.id) === item.updatedAt) continue;
    const chat = await copyChat(item, pass);
    if (!chat) {
      empty.add(item.id);
      continue;
    }
    copied.push({
      id: item.id,
      title: item.title || createHistoryTitleFromMessages(chat.messages),
      createdAt: chat.createdAt,
      updatedAt: chat.updatedAt,
      parentChatId: chat.parentChatId ?? null,
      branchedFromMessageId: chat.branchedFromMessageId ?? null,
      isPinned: item.isPinned,
      pinnedAt: item.pinnedAt,
    });
  }
  await listChats(copied, pass);
  return { updatedAt: new Map(items.map((item) => [item.id, item.updatedAt])), empty };
}

/**
 * The cleanup deletes every original, also one that the plaintext list lost. The TEE names such a
 * chat only while it has no encrypted version, so the others are looked for and compared here.
 */
async function compareUnlistedOriginals(pass: Pass, listed: ReadonlyMap<string, number>) {
  const stored = await pass.transport.getHistory();
  if (!stored) return;
  for (const chat of decryptChatHistoryDocument(stored, pass.keyring).items) {
    if (listed.has(chat.id) || pass.memory.encryptedOnly.has(chat.id)) continue;
    if (!(await copyChat(chat, pass))) pass.memory.encryptedOnly.add(chat.id);
  }
}

/**
 * The TEE refuses the cleanup while it stores a plaintext chat without an encrypted version, and
 * names those chats: the chat list does not show them. They are copied and listed like the others.
 */
async function deleteOriginals(pass: Pass, listed: ReadonlyMap<string, number>) {
  await compareUnlistedOriginals(pass, listed);
  for (let round = 1; ; round += 1) {
    pass.beforeWrite?.();
    try {
      await pass.transport.deletePlaintextChats();
      return;
    } catch (error) {
      const { chatIds } = (error as { details?: { chatIds?: unknown } }).details ?? {};
      if (!Array.isArray(chatIds) || !chatIds.length || round >= MAX_ATTEMPTS) throw error;
      for (const chatId of chatIds.map(String)) {
        const chat = await readOriginal({ id: chatId }, pass);
        if (!chat.messages.length) throw error;
        const { createdAt, updatedAt, parentChatId, branchedFromMessageId } = chat;
        const title = createHistoryTitleFromMessages(chat.messages);
        // Listed before it is copied: once it has a copy, the TEE no longer names it, and a pass that
        // stopped in between would leave a chat that no list shows.
        await listChats([{ id: chatId, title, createdAt, updatedAt, parentChatId, branchedFromMessageId, isPinned: false, pinnedAt: null }], pass);
        await copyChat({ id: chatId }, pass);
      }
    }
  }
}

/**
 * One pass. `activate` turns on encrypted chats for an account that still saves plaintext ones.
 * `deleteOriginals` deletes the originals after comparing all of them. If a listed chat, or the
 * whole list, turned out empty for the first time, that may be a failed read: nothing is deleted
 * until a later pass sees it empty again.
 */
export async function upgradePlaintextChats(options: Pass & { deleteOriginals: boolean }): Promise<{ listed: number; deleted: boolean }> {
  const { transport, memory } = options;
  const { updatedAt, empty } = await copyListedChats(options);
  const listed = updatedAt.size;
  if (options.activate && listed) {
    options.beforeWrite?.();
    await transport.activateEncryptedChats();
    // From here on the TEE accepts no new plaintext turn. Add the ones saved during the copy.
    await copyListedChats(options, updatedAt);
  }
  const settled = [...empty].every((name) => memory.empty.has(name));
  memory.empty = empty;
  if (!options.deleteOriginals || !settled) return { listed, deleted: false };
  await deleteOriginals(options, updatedAt);
  return { listed, deleted: true };
}
