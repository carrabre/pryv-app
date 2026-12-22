import React from 'react';
import renderer, { act } from 'react-test-renderer';

import { useChatHistory, type UseChatHistoryReturn } from '@/hooks/useChatHistory';
import { decryptChatDocument, type ChatKeyring } from '@/lib/chat/encryptedV2';

// Chats from before encrypted storage: the real list hook on a server that still holds them.
// lib/chat/plaintextUpgrade.ts has its own tests, with random failures.

let mockUser: { encryptedChatV2Enabled: boolean; hasLegacyChats: boolean; encryptedChatV2EnabledAt: number | null };
let mockRefreshUser: () => Promise<void>;
jest.mock('@/providers/AccountProvider', () => ({
  useAccount: () => ({
    user: mockUser,
    refreshUser: () => mockRefreshUser(),
    isEncryptedChatWalletSupported: true,
    hasResolvedAuth: true,
    isAuthenticated: true,
    isWalletAutoConnecting: false,
    canSignAuthenticatedRequests: true,
  }),
}));
jest.mock('@/constants/api', () => ({ buildTeeEnclaveUrl: (path: string) => `https://api.example.com/${path.replace(/^\/+/, '')}` }));
jest.mock('@/utils/api', () => ({ buildAuthMessage: (action: string) => `auth:${action}`, buildWalletAuthHeaders: () => ({}) }));
let mockPending: { status: string; startedAt: number }[] = [];
jest.mock('@/utils/pendingPromptRequests', () => ({ loadPendingPromptRequests: async () => mockPending }));

// Before an account key exists, only the random key in this phone opens the copies.
let mockKeys: ChatKeyring;
jest.mock('@/lib/chat/accountKeysClient', () => ({
  getChatKeyring: async () => mockKeys,
  invalidateChatKeyring: () => {},
  STORAGE_UPGRADED_MESSAGE: 'upgraded',
  accountKeyTransport: ({ userHash }: { userHash: string }) =>
    jest.requireActual('@/lib/chat/accountKeys').createStorageTransport(userHash, async (method: string, path: string, { query, body }: any) => {
      const url = new URL(`https://api.example.com${path}`);
      for (const [name, value] of Object.entries(query ?? {})) url.searchParams.set(name, String(value));
      const response = await fetch(url.toString(), { method, body: body && JSON.stringify(body) });
      return { status: response.status, body: JSON.parse(await response.text()) };
    }),
}));

const phoneKey = (user: string): ChatKeyring => ({ userHash: user, walletWrapKey: new Uint8Array(32).fill(7), writeFormat: 'legacy' });
const accountKey = (user: string): ChatKeyring => ({
  userHash: user,
  walletWrapKey: null,
  account: { key: new Uint8Array(32).fill(9), keyEpoch: 1, accountKeyId: 'a'.repeat(32) },
  writeFormat: 'account',
});

// What the hook learned about an account outlives the hook, so every test has its own.
let accounts = 0;

/** A server with these older chats, and the hook of a signed-in user on it. */
async function open(texts: (string | null)[], keysOf: (user: string) => ChatKeyring) {
  const user = String((accounts += 1)).padStart(64, '0');
  mockKeys = keysOf(user);
  const plain = new Map(texts.map((content, i) => [`chat-${i + 1}`, [{ id: 'm1', role: 'user', content, createdAt: 1766000000000 + i }]]));
  const chats = new Map<string, any>();
  const server = { history: null as any, active: false, calls: [] as string[], failWrites: false };
  let render = () => {};
  mockUser = { encryptedChatV2Enabled: false, hasLegacyChats: plain.size > 0, encryptedChatV2EnabledAt: null };
  mockRefreshUser = async () => {
    mockUser = { encryptedChatV2Enabled: server.active, hasLegacyChats: plain.size > 0, encryptedChatV2EnabledAt: null };
    render();
  };
  const reply = (status: number, body: unknown) => ({ ok: status < 300, status, text: async () => JSON.stringify(body) });
  const write = (current: any, body: any, store: (document: any) => void) => {
    if (server.failWrites) return reply(503, { error: 'Storage is unavailable.', code: 'STORAGE_UNAVAILABLE' });
    if ((current?.revision ?? 0) !== body.expectedRevision) return reply(409, { code: 'REVISION_CONFLICT' });
    store(body.document);
    return reply(200, {});
  };
  global.fetch = jest.fn(async (input: string, init?: { method?: string; body?: string }) => {
    const url = new URL(input);
    const body = init?.body ? JSON.parse(init.body) : null;
    const route = `${init?.method ?? 'GET'} ${url.pathname}`;
    const chatId = url.searchParams.get('chatId') ?? body?.chatId;
    server.calls.push(body?.scope ? `${route} ${body.scope}` : route);
    switch (route) {
      case 'GET /chat-history':
        return reply(200, [...plain.keys()].map((id) => ({ id, title: `Title of ${id}`, updatedAt: 1766000000000 })));
      case 'GET /chat':
        return reply(200, { messages: plain.get(chatId) ?? [], piiParameters: {} });
      case 'POST /v2/chat-mode/activate':
        server.active = true;
        return reply(200, {});
      case 'GET /v2/chat-history':
        return server.history ? reply(200, { document: server.history }) : reply(404, {});
      case 'PUT /v2/chat-history':
        return write(server.history, body, (document) => { server.history = document; });
      case 'GET /v2/chat':
        return chats.has(chatId) ? reply(200, { document: chats.get(chatId) }) : reply(404, {});
      case 'PUT /v2/chat':
        return write(chats.get(chatId), body, (document) => chats.set(chatId, document));
      case 'DELETE /v2/chat':
        plain.delete(chatId);
        chats.delete(chatId);
        return reply(200, {});
      case 'DELETE /v2/chats':
        plain.clear();
        return reply(200, {});
      default:
        return reply(500, { error: `unexpected ${route}` });
    }
  }) as unknown as typeof fetch;

  let latest!: UseChatHistoryReturn;
  function Harness() {
    const [, update] = React.useReducer((count: number) => count + 1, 0);
    render = update;
    latest = useChatHistory(user, { walletAddress: '0xabc', signMessage: async () => '0x' });
    return null;
  }
  let tree!: renderer.ReactTestRenderer;
  await act(async () => { tree = renderer.create(<Harness />); });
  // In steps, because the hook sets its next timer in an effect, and effects run when an act ends.
  const later = async (ms: number) => {
    for (let left = ms; left > 0; left -= 10_000) await act(async () => { await jest.advanceTimersByTimeAsync(Math.min(left, 10_000)); });
  };
  const load = async () => {
    // The list waits between two tries, so time has to pass while it loads.
    let loaded: unknown = null;
    act(() => { latest.fetchChatHistory(user, { force: true }).then(() => { loaded = true; }, (error) => { loaded = error; }); });
    await later(3000);
    return loaded;
  };
  const cleanups = () => server.calls.filter((call) => call === 'DELETE /v2/chats plaintext').length;
  const copy = (id: string) => decryptChatDocument(chats.get(id), mockKeys, id).messages.map((message) => message.content);
  return { user, plain, chats, server, hook: () => latest, load, later, cleanups, copy, close: () => act(async () => { tree.unmount(); }) };
}

const savedFetch = global.fetch;
let page: Awaited<ReturnType<typeof open>> | null = null;
beforeEach(() => {
  jest.useFakeTimers({ now: new Date('2026-12-22T12:00:00Z') });
  mockPending = [];
});
afterEach(async () => {
  await page?.close();
  page = null;
  jest.useRealTimers();
  global.fetch = savedFetch;
});
const titles = (hook: UseChatHistoryReturn) => hook.chatHistory.map((chat) => chat.title).sort();

it('deletes the readable originals a minute after the chats have moved, if an account key opens them', async () => {
  page = await open(['one', 'two'], accountKey);
  const { hook, plain, load, later, cleanups, copy } = page;
  expect(await load()).toBe(true);
  expect(titles(hook())).toEqual(['Title of chat-1', 'Title of chat-2']);
  // The server's workers can still hold an older copy of a chat that just changed.
  await later(50_000);
  expect([cleanups(), plain.size]).toEqual([0, 2]);
  await later(70_000);
  expect([cleanups(), plain.size]).toEqual([1, 0]);
  expect([copy('chat-1'), copy('chat-2')]).toEqual([['one'], ['two']]);
  expect(titles(hook())).toEqual(['Title of chat-1', 'Title of chat-2']);
  expect(hook().olderChatsNotice).toBeNull();
  // The account has no older chats any more, so nothing runs again.
  await later(60 * 60_000);
  expect(cleanups()).toBe(1);
});

it('keeps the originals while only this phone can open the copies', async () => {
  page = await open(['one'], phoneKey);
  const { plain, load, later, cleanups, copy } = page;
  await load();
  expect(copy('chat-1')).toEqual(['one']);
  await later(60 * 60_000);
  await load();
  await later(60 * 60_000);
  expect([cleanups(), plain.size]).toEqual([0, 1]);
});

it('does not delete originals while a prompt of this phone runs', async () => {
  page = await open(['one'], accountKey);
  const { plain, load, later, cleanups } = page;
  mockPending = [{ status: 'streaming', startedAt: Date.now() }];
  await load();
  await later(5 * 60_000);
  expect([cleanups(), plain.size]).toEqual([0, 1]);
  mockPending = [];
  await later(3 * 60_000);
  expect([cleanups(), plain.size]).toEqual([1, 0]);
});

it('deletes nothing that its copy lacks, says so, and finishes later', async () => {
  page = await open(['one'], accountKey);
  const { hook, plain, server, load, later, cleanups, copy } = page;
  await load();
  // A last turn of the plaintext chat, and storage that takes no write.
  plain.get('chat-1')!.push({ id: 'm2', role: 'assistant', content: 'late answer', createdAt: 1766000000009 });
  server.failWrites = true;
  await later(5 * 60_000);
  expect([cleanups(), plain.size]).toEqual([0, 1]);
  expect(hook().olderChatsNotice).toMatch(/originals could not be deleted yet/);
  server.failWrites = false;
  await later(60 * 60_000);
  expect([cleanups(), plain.size]).toEqual([1, 0]);
  expect(copy('chat-1')).toEqual(['one', 'late answer']);
  expect(hook().olderChatsNotice).toBeNull();
});

it('names the older chat that keeps the others from moving, and still lists and opens those', async () => {
  page = await open(['one', null], phoneKey);
  const { user, hook, server, load, later, chats } = page;
  expect(await load()).toBe(true);
  expect(hook().olderChatsNotice).toMatch(/^Your older chat “Title of chat-2” \(.*\) could not be read/);
  expect(titles(hook())).toEqual(['Title of chat-1', 'Title of chat-2']);
  expect(server.active).toBe(false);
  let opened: unknown;
  act(() => { void hook().fetchChat(user, 'chat-1').then((chat) => { opened = chat; }); });
  await later(1000);
  expect(opened).toMatchObject({ messages: [{ content: 'one' }] });

  // Opening the list again does not read every chat again at once.
  const reads = () => server.calls.filter((call) => call === 'GET /chat').length;
  const before = reads();
  await load();
  expect(reads()).toBe(before);

  // Once the user has deleted that chat, the others move at the next look.
  await act(async () => { await hook().deleteChat(user, 'chat-2'); });
  expect(hook().olderChatsNotice).toBeNull();
  await load();
  expect(server.active).toBe(true);
  expect([...chats.keys()]).toEqual(['chat-1']);
  expect(titles(hook())).toEqual(['Title of chat-1']);
});
