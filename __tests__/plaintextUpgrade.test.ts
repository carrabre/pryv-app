import { randomBytes } from '@noble/hashes/utils';
import { createStorageTransport, StorageApiError, type StorageRequest } from '@/lib/chat/accountKeys';
import {
  decryptChatDocument,
  decryptChatHistoryDocument,
  encryptChatDocument,
  encryptChatHistoryDocument,
  type ChatKeyring,
} from '@/lib/chat/encryptedV2';
import {
  createPlaintextUpgradeMemory,
  parsePlaintextChat,
  UnreadableOlderChatError,
  upgradePlaintextChats,
} from '@/lib/chat/plaintextUpgrade';

// Port of pryv-chat-ui lib/chat/plaintext-upgrade.node.test.ts, and random failures at the end.
const USER = '1'.repeat(64);
type Message = { id: string; role: string; content: string; createdAt: number; summary?: string };
type PlainChat = { messages: Message[]; piiParameters: Record<string, string>; updatedAt: number };
type Reply = { status: number; body: any };
/** Answers instead of the server, or changes something and lets the request through. */
type Hook = (method: string, path: string, options: any) => Reply | undefined | Promise<Reply | undefined>;

const id = (n: number) => `chat-${n}-0000-0000`;
const turn = (n: number, content: string, extra = {}): Message => ({
  id: `message-${n}`,
  role: n % 2 ? 'user' : 'assistant',
  content,
  createdAt: 1766000000000 + n,
  ...extra,
});
const clone = (value: unknown) => JSON.parse(JSON.stringify(value));

/** The TEE's rules for plaintext chats, encrypted chats and the cleanup, in memory. */
function setup(count = 3) {
  const keyring: ChatKeyring = { userHash: USER, walletWrapKey: randomBytes(32), writeFormat: 'legacy' };
  const plain = new Map<string, PlainChat>();
  const list = new Map<string, number>();
  const chats = new Map<string, any>();
  const server = {
    history: null as any,
    active: false,
    cleanups: 0,
    hook: (() => undefined) as Hook,
    /** Runs after every change. */
    changed: (_what: string) => {},
  };
  const save = (chatId: string, chat: Partial<PlainChat>) => {
    const old = plain.get(chatId) ?? { messages: [], piiParameters: {}, updatedAt: 1766000000000 };
    plain.set(chatId, { ...old, ...chat, updatedAt: old.updatedAt + 1 });
    list.set(chatId, old.updatedAt + 1);
  };
  for (let n = 1; n <= count; n += 1) {
    save(id(n), { messages: [turn(1, `question ${n}`), turn(2, `answer ${n}`)], piiParameters: { '<PERSON_1>': `Person ${n}` } });
  }
  const ok = (body: unknown): Reply => ({ status: 200, body: clone(body) });
  const conflict: Reply = { status: 409, body: { error: 'conflict', code: 'REVISION_CONFLICT' } };
  const request: StorageRequest = async (method, path, options) => {
    const answer = await server.hook(method, path, options);
    if (answer) return answer;
    const { query, body } = options;
    if (path === '/chat-history') {
      expect(query?.legacyMigration).toBe('1');
      return ok([...list].map(([chatId, updatedAt]) => ({ id: chatId, title: `Title ${chatId}`, updatedAt })));
    }
    if (path === '/chat') return ok(plain.get(String(query?.chatId)) ?? { messages: [], piiParameters: {} });
    if (path === '/v2/chat-mode/activate') {
      server.active = true;
      return ok({ activated: true });
    }
    if (path === '/v2/chats') {
      expect(body?.scope).toBe('plaintext');
      server.cleanups += 1;
      const uncopied = [...plain].filter(([chatId, chat]) => !chats.has(chatId) && chat.messages.length).map(([chatId]) => chatId);
      if (uncopied.length) return { status: 409, body: { error: 'Not copied yet', code: 'PLAINTEXT_NOT_CONVERTED', chatIds: uncopied } };
      plain.clear();
      list.clear();
      server.changed('cleanup');
      return ok({ deleted: true });
    }
    const chat = path === '/v2/chat';
    const stored = chat ? chats.get(String(query?.chatId ?? body?.chatId)) : server.history;
    if (method === 'GET') return stored ? ok({ document: stored }) : { status: 404, body: null };
    if ((stored?.revision ?? 0) !== body?.expectedRevision) return conflict;
    if (chat) chats.set(String(body?.chatId), clone(body?.document));
    else server.history = clone(body?.document);
    server.changed(path);
    return ok({});
  };
  const transport = createStorageTransport(USER, request, { sleep: async () => {} });
  const memory = createPlaintextUpgradeMemory();
  const pass = (options: Partial<Parameters<typeof upgradePlaintextChats>[0]> = {}) =>
    upgradePlaintextChats({ transport, keyring, memory, activate: !server.active, deleteOriginals: false, ...options });
  const read = (chatId: string) => decryptChatDocument(chats.get(chatId), keyring, chatId);
  const texts = (chatId: string) => read(chatId).messages.map((message) => message.content);
  const listed = () => (server.history ? decryptChatHistoryDocument(server.history, keyring).items.map((item) => item.id) : []);
  return { server, plain, list, chats, save, pass, read, texts, listed, keyring, request };
}

it('copies and activates in the first pass, and only a later one deletes the originals', async () => {
  const { server, plain, pass, read, listed } = setup();
  expect(await pass()).toEqual({ listed: 3, deleted: false });
  expect(server.active).toBe(true);
  expect(server.cleanups).toBe(0);
  expect(plain.size).toBe(3);
  expect(listed().sort()).toEqual([id(1), id(2), id(3)]);
  const { messages, piiParameters } = read(id(2));
  expect(messages).toEqual([turn(1, 'question 2'), turn(2, 'answer 2')]);
  expect(piiParameters).toEqual({ '<PERSON_1>': 'Person 2' });
  expect(await pass({ deleteOriginals: true })).toEqual({ listed: 3, deleted: true });
  expect(plain.size).toBe(0);
});

it('stops at a chat that cannot be read: nothing is activated or deleted', async () => {
  const broken: Reply[] = [
    { status: 503, body: { error: 'Encrypted storage is unavailable.', code: 'STORAGE_UNAVAILABLE' } },
    // What the storage gateway answers, passed on as if it were the chat.
    { status: 200, body: { error: { message: 'Too Many Requests' } } },
    { status: 200, body: { messages: [{ id: 'm', role: 'user', content: null }], piiParameters: {} } },
    { status: 200, body: { messages: [turn(1, 'one'), turn(1, 'two')], piiParameters: {} } },
  ];
  for (const answer of broken) {
    const { server, plain, pass, texts } = setup();
    server.hook = (_method, path, { query }) => (path === '/chat' && query.chatId === id(2) ? answer : undefined);
    await expect(pass()).rejects.toThrow(/could not be read/);
    expect(server.active).toBe(false);
    expect(plain.size).toBe(3);
    // The next pass continues, although the first one already stored a copy of chat 1.
    server.hook = () => undefined;
    await pass();
    expect(texts(id(2))).toEqual(['question 2', 'answer 2']);
  }
});

it('does not take a chat or a list that reads empty for gone the first time', async () => {
  const { server, plain, chats, pass, texts, listed } = setup();
  // An enclave that answers a storage error with an empty chat.
  server.hook = (_method, path, { query }) =>
    path === '/chat' && query.chatId === id(2) ? { status: 200, body: { messages: [], piiParameters: {} } } : undefined;
  expect((await pass({ deleteOriginals: true })).deleted).toBe(false);
  expect(chats.has(id(2))).toBe(false);
  expect(plain.size).toBe(3);
  server.hook = () => undefined;
  await pass({ deleteOriginals: true });
  expect(texts(id(2))).toEqual(['question 2', 'answer 2']);
  expect(listed()).toContain(id(2));
  expect(plain.size).toBe(0);

  // A chat that is really gone, but still listed, does not block the cleanup for ever.
  const gone = setup();
  gone.plain.delete(id(3));
  await gone.pass();
  expect(gone.listed().sort()).toEqual([id(1), id(2)]);
  expect((await gone.pass({ deleteOriginals: true })).deleted).toBe(true);
  expect(gone.list.size).toBe(0);

  const other = setup();
  await other.pass();
  other.server.hook = (_method, path) => (path === '/chat-history' ? { status: 200, body: [] } : undefined);
  expect(await other.pass({ deleteOriginals: true })).toEqual({ listed: 0, deleted: false });
  expect(other.plain.size).toBe(3);
});

it('adds turns saved in a plaintext chat while the copies are made', async () => {
  const { server, save, plain, pass, texts } = setup();
  const add = (n: number, content: string) => save(id(1), { messages: [...(plain.get(id(1))?.messages ?? []), turn(n, content)] });
  server.hook = (method, path, { body }) => {
    // Chat 1 is already copied when its next question and answer are saved.
    if (method === 'PUT' && path === '/v2/chat' && body.chatId === id(3)) {
      server.hook = () => undefined;
      add(3, 'NEW QUESTION');
      add(4, 'NEW ANSWER');
    }
    return undefined;
  };
  await pass();
  expect(texts(id(1))).toEqual(['question 1', 'answer 1', 'NEW QUESTION', 'NEW ANSWER']);
  // An answer that was still streaming then, and a summary added to an older message.
  add(5, 'LATE TURN');
  const [first, second, ...rest] = plain.get(id(1))?.messages ?? [];
  save(id(1), { messages: [first, { ...second, summary: 'late summary' }, ...rest] });
  expect((await pass({ deleteOriginals: true })).deleted).toBe(true);
  expect(texts(id(1))).toEqual(['question 1', 'answer 1', 'NEW QUESTION', 'NEW ANSWER', 'LATE TURN']);
});

it('keeps the originals while the encrypted copy cannot be made to match', async () => {
  const { server, plain, chats, pass } = setup();
  await pass();
  // Storage keeps serving a copy of chat 2 without its answer.
  const short = clone(chats.get(id(2)));
  short.messages.pop();
  server.hook = (method, path, { query, body }) =>
    path !== '/v2/chat' || (query?.chatId ?? body?.chatId) !== id(2)
      ? undefined
      : method === 'GET'
        ? { status: 200, body: { document: short } }
        : { status: 200, body: {} };
  await expect(pass({ deleteOriginals: true, memory: createPlaintextUpgradeMemory() })).rejects.toThrow(/nothing was deleted/);
  expect(server.cleanups).toBe(0);
  expect(plain.size).toBe(3);
});

it('copies and lists plaintext chats that the list lost, whether or not they have an encrypted version', async () => {
  const { server, list, plain, chats, pass, texts, listed, read, keyring } = setup(5);
  for (const n of [1, 2, 3, 4]) list.delete(id(n));
  // Chat 4 has an encrypted version without its answer. The TEE does not name such a chat.
  chats.set(id(4), encryptChatDocument({ chatId: id(4), revision: 1, createdAt: 1, updatedAt: 1, messages: [turn(1, 'question 4')], userWrapKey: keyring }));
  const item = { id: id(4), title: 'four', createdAt: 1, updatedAt: 1, isPinned: false, pinnedAt: null };
  server.history = encryptChatHistoryDocument({ revision: 1, createdAt: 1, updatedAt: 1, items: [item], userWrapKey: keyring });
  await pass();
  expect(listed()).toEqual([id(4), id(5)]);
  expect((await pass({ deleteOriginals: true })).deleted).toBe(true);
  expect(plain.size).toBe(0);
  expect(listed()).toHaveLength(5);
  expect(texts(id(1))).toEqual(['question 1', 'answer 1']);
  expect(texts(id(4))).toEqual(['question 4', 'answer 4']);
  expect(read(id(1)).piiParameters).toEqual({ '<PERSON_1>': 'Person 1' });

  // A refusal that names nothing deletes nothing and is reported.
  const other = setup();
  await other.pass();
  other.server.hook = (_method, path) => (path === '/v2/chats' ? { status: 503, body: { code: 'STORAGE_UNAVAILABLE' } } : undefined);
  await expect(other.pass({ deleteOriginals: true })).rejects.toBeInstanceOf(StorageApiError);
  expect(other.plain.size).toBe(3);
});

it('does not bring back a message edited away in the encrypted chat', async () => {
  const { chats, plain, pass, texts, read, keyring } = setup(1);
  await pass();
  const messages = [turn(3, 'edited question'), turn(4, 'other answer')];
  chats.set(id(1), encryptChatDocument({ ...read(id(1)), revision: 2, messages, userWrapKey: keyring }));
  expect((await pass({ deleteOriginals: true })).deleted).toBe(true);
  expect(texts(id(1))).toEqual(['edited question', 'other answer']);
  expect(plain.size).toBe(0);
});

it('never writes over what another device stored between its read and its write', async () => {
  const { server, chats, pass, texts, keyring, plain } = setup();
  server.hook = (method, path, { body }) => {
    if (method !== 'PUT' || path !== '/v2/chat' || body.chatId !== id(2)) return undefined;
    server.hook = () => undefined;
    const messages = [...(plain.get(id(2))?.messages ?? []), turn(3, 'from the other phone')];
    const times = { createdAt: 1, updatedAt: 2, piiParameters: { '<PERSON_1>': 'Person 2' } };
    chats.set(id(2), encryptChatDocument({ chatId: id(2), revision: 1, ...times, messages, userWrapKey: keyring }));
    return undefined;
  };
  await pass();
  expect(texts(id(2))).toEqual(['question 2', 'answer 2', 'from the other phone']);

  // The user deletes the chats while they are copied: nothing more is written.
  const deleted = setup();
  const beforeWrite = () => {
    if (deleted.chats.size) throw new Error('Chats were deleted.');
  };
  await expect(deleted.pass({ beforeWrite })).rejects.toThrow('Chats were deleted.');
  expect(deleted.chats.size).toBe(1);
  expect(deleted.server.active).toBe(false);
});

it('deletes nothing with a key that does not open the encrypted copies', async () => {
  const { pass, plain, server, texts } = setup();
  await pass();
  const otherPhone: ChatKeyring = { userHash: USER, walletWrapKey: randomBytes(32), writeFormat: 'legacy' };
  await expect(pass({ deleteOriginals: true, keyring: otherPhone, memory: createPlaintextUpgradeMemory() })).rejects.toThrow();
  expect(plain.size).toBe(3);
  expect(server.cleanups).toBe(0);
  expect(texts(id(1))).toEqual(['question 1', 'answer 1']);
});

it('names the older chat that stops the upgrade, with what the user can do', async () => {
  const problem = (run: Promise<unknown>) =>
    run.then(
      () => {
        throw new Error('the pass did not stop');
      },
      (error) => (error instanceof UnreadableOlderChatError ? error.message : null)
    );
  const { server, save, plain, list, pass } = setup();
  save(id(2), { messages: [turn(1, 'question 2'), turn(2, null as unknown as string)] });
  const message = (await problem(pass())) ?? '';
  expect(message).toMatch(/^Your older chat “Title chat-2-0000-0000” \(.*\d.*\) could not be read, so your older chats have not moved/);
  expect(message).toMatch(/Nothing was deleted, and Pryv keeps trying\. If this message stays, delete that chat or contact support\.$/);
  expect([plain.size, server.cleanups, server.active]).toEqual([3, 0, false]);
  // Once the account is encrypted-only, its list does not show this chat: it cannot be deleted there.
  expect(await problem(pass({ activate: false }))).toMatch(/it has not moved to encrypted storage.* If this message stays, contact support\.$/);
  // Once the user has deleted it, the others move.
  plain.delete(id(2));
  list.delete(id(2));
  expect(await pass()).toEqual({ listed: 2, deleted: false });
  // A lost connection or a refused signature says nothing about the chat.
  for (const status of [0, 403]) {
    server.hook = (_method, path) => {
      if (path !== '/chat') return undefined;
      if (!status) throw new TypeError('Network request failed');
      return { status, body: { error: 'Refused' } };
    };
    expect(await problem(pass())).toBeNull();
  }
  // An entry of the list that cannot be read has no name to show.
  server.hook = (_method, path) => (path === '/chat-history' ? { status: 200, body: [{ title: 'No id' }] } : undefined);
  expect(await problem(pass())).toMatch(/^Your list of older chats could not .* stays, contact/);
});

it('reads plaintext chats strictly, in either key style, with times in seconds or milliseconds', () => {
  const chat = parsePlaintextChat(
    {
      messages: [
        { id: 7, role: 'user', content: 'hi', created_at: '2026-01-02T03:04:05Z' },
        { id: 8, role: 'assistant', content: 'hello', created_at: 1766000000 },
      ],
      pii_parameters: { '<PERSON_1>': 'Ada' },
      parent_chat_id: 'parent',
      created_at: 1766000000000,
    },
    id(1)
  );
  expect(chat.messages.map((message) => message.id)).toEqual(['7', '8']);
  expect(chat.messages.map((message) => message.createdAt)).toEqual([Date.parse('2026-01-02T03:04:05Z'), 1766000000000]);
  expect(chat).toMatchObject({ createdAt: 1766000000000, parentChatId: 'parent', piiParameters: { '<PERSON_1>': 'Ada' } });
  for (const raw of [null, {}, [], { messages: [null] }, { messages: [], piiParameters: [] }]) {
    expect(() => parsePlaintextChat(raw, id(1))).toThrow(/could not be read/);
  }
});

// Random passes of two phones that hold the same account key, on one server. Requests of both
// interleave. Any request can fail before or after it took effect, answer with rubbish, or be the
// last one before the app is closed, and other devices write and delete meanwhile. The ledger knows
// every message that the user wrote and did not delete.
function chaos(seed: number) {
  let state = seed;
  const random = () => {
    state = (Math.imul(state, 1103515245) + 12345) >>> 0;
    return (state >>> 8) / 2 ** 24;
  };
  const chance = (p: number) => random() < p;
  const pick = <T,>(items: T[]) => items[Math.floor(random() * items.length)];
  const world = setup(1 + Math.floor(random() * 5));
  const { server, plain, list, chats, save, read, keyring, request } = world;
  const ledger = new Map<string, Set<string>>();
  const wrote = (chatId: string, message: Message) => ledger.set(chatId, (ledger.get(chatId) ?? new Set()).add(message.id));
  for (const [chatId, chat] of plain) chat.messages.forEach((message) => wrote(chatId, message));
  let next = 100;
  const lost: string[] = [];
  /** Every message of the ledger is in an original or in an encrypted copy. */
  const check = (what: string) => {
    for (const [chatId, messageIds] of ledger) {
      const held = new Set([...(plain.get(chatId)?.messages ?? []), ...(chats.has(chatId) ? read(chatId).messages : [])].map((message) => message.id));
      for (const messageId of messageIds) if (!held.has(messageId)) lost.push(`${what}: ${chatId}/${messageId}`);
    }
  };
  server.changed = check;
  // A list that lost an entry, and one with a chat that never had a message.
  if (chance(0.4)) list.delete(pick([...list.keys()]));
  if (chance(0.3)) save(id(50), { messages: [] });

  const others = () => {
    const chatIds = [...ledger.keys()];
    if (!chatIds.length) return;
    const chatId = pick(chatIds);
    if (!server.active && plain.has(chatId) && chance(0.7)) {
      const message = turn(next++, 'written in the plaintext chat');
      wrote(chatId, message);
      save(chatId, { messages: [...(plain.get(chatId)?.messages ?? []), message] });
    } else if (chats.has(chatId) && chance(0.7)) {
      const copy = read(chatId);
      const message = turn(next++, 'written in the encrypted chat');
      wrote(chatId, message);
      chats.set(chatId, encryptChatDocument({ ...copy, revision: copy.revision + 1, messages: [...copy.messages, message], userWrapKey: keyring }));
    } else if (chance(0.2)) {
      // DELETE /v2/chat: every version of the chat goes.
      ledger.delete(chatId);
      plain.delete(chatId);
      list.delete(chatId);
      chats.delete(chatId);
    }
  };

  const phone = (failures: number) => {
    let closed = false;
    const link: StorageRequest = async (method, path, options) => {
      for (let turns = Math.floor(random() * 6); turns > 0; turns -= 1) await Promise.resolve();
      if (chance(0.08 * Math.sign(failures))) others();
      if (chance(0.02 * failures)) closed = true;
      if (closed) throw new Error('the app was closed');
      if (chance(0.05 * failures)) {
        const kind = pick(['offline', 'error', 'busy', 'rubbish', 'lost']);
        if (kind === 'offline') throw new TypeError('Network request failed');
        if (kind === 'error') return { status: pick([500, 503]), body: { error: 'Storage is unavailable.', code: 'STORAGE_UNAVAILABLE' } };
        if (kind === 'busy') return { status: 429, body: { code: 'RATE_LIMITED', retryAfter: 1 } };
        if (kind === 'rubbish' && method === 'GET') return { status: 200, body: pick([{ messages: [], piiParameters: {} }, { error: 'Too many requests' }, [], null]) };
        await request(method, path, options);
        throw new TypeError('The connection was lost');
      }
      return request(method, path, options);
    };
    const transport = createStorageTransport(USER, link, { sleep: async () => {} });
    const memory = createPlaintextUpgradeMemory();
    return async (deleteOriginals: boolean) => {
      const result = await upgradePlaintextChats({ transport, keyring, memory, activate: !server.active, deleteOriginals });
      // hooks/useChatHistory.ts: an account that lists no older chat starts with encrypted ones.
      if (!result.listed && !server.active) await transport.activateEncryptedChats();
      return result;
    };
  };
  return { world, ledger, lost, check, phone, random, chance };
}

it('loses no message in 300 random runs with two phones, failures and an app that is closed', async () => {
  let failedPasses = 0;
  let cleanedInChaos = 0;
  for (let seed = 1; seed <= 300; seed += 1) {
    const { world, ledger, lost, check, phone, random, chance } = chaos(seed);
    const { server, plain, listed, read, chats } = world;
    let phones = [phone(1), phone(1)];
    for (let round = 0; round < 5; round += 1) {
      // The hook allows a cleanup only a minute after the account became encrypted-only.
      const isSettled = server.active;
      const passes = phones.filter(() => chance(0.85)).map((pass) => pass(isSettled && chance(0.8)));
      const results = await Promise.allSettled(passes);
      failedPasses += results.filter((result) => result.status === 'rejected').length;
      cleanedInChaos += results.filter((result) => result.status === 'fulfilled' && result.value.deleted).length;
      // An app that was closed starts again without its memory.
      phones = phones.map((pass) => (random() < 0.4 ? phone(1) : pass));
    }
    // In the end one phone finishes undisturbed.
    const last = phone(0);
    let finished = false;
    for (let round = 0; round < 4 && !finished; round += 1) finished = (await last(server.active)).deleted;
    check('end');
    expect({ seed, lost }).toEqual({ seed, lost: [] });
    expect({ seed, finished, originals: [...plain.values()].filter((chat) => chat.messages.length).length }).toEqual({ seed, finished: true, originals: 0 });
    for (const [chatId, messageIds] of ledger) {
      expect(chats.has(chatId)).toBe(true);
      const stored = read(chatId).messages.map((message) => message.id);
      expect({ seed, chatId, twice: stored.length - new Set(stored).size }).toEqual({ seed, chatId, twice: 0 });
      expect({ seed, chatId, isListed: listed().includes(chatId) }).toEqual({ seed, chatId, isListed: true });
      for (const messageId of messageIds) expect(stored).toContain(messageId);
    }
  }
  // The runs did what they are for.
  expect(failedPasses).toBeGreaterThan(300);
  expect(cleanedInChaos).toBeGreaterThan(100);
}, 180_000);

it('notices a loss: the check above fails for a cleanup that compares nothing', async () => {
  let losses = 0;
  for (let seed = 1; seed <= 40; seed += 1) {
    const { world, lost, phone } = chaos(seed);
    await phone(0)(false);
    // A turn that the copy does not have.
    const [chatId] = world.chats.keys();
    const message = turn(999, 'not copied');
    world.save(chatId, { messages: [...(world.plain.get(chatId)?.messages ?? []), message] });
    world.server.changed('nothing yet');
    expect(lost).toEqual([]);
    world.plain.clear();
    world.server.changed('cleanup without a comparison');
    losses += lost.length;
  }
  expect(losses).toBeGreaterThan(0);
}, 60_000);
