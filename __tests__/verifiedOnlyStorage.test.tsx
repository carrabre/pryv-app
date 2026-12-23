import React from 'react';
import renderer, { act } from 'react-test-renderer';
import { sha256 } from '@noble/hashes/sha2';
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils';

import { useChatHistory, type ChatMessage, type SaveEncryptedChatSnapshotInput, type UseChatHistoryReturn } from '@/hooks/useChatHistory';
import {
  decryptChatDocument,
  decryptChatHistoryDocument,
  encryptChatDocument,
  encryptChatHistoryDocument,
  type EncryptedChatDocumentV2,
  type EncryptedChatHistoryDocumentV2,
  type PlainChatDocumentV2,
} from '@/lib/chat/encryptedV2';

const USER = 'b'.repeat(64);
const WRAP_KEY = new Uint8Array(32).fill(7);

let mockAccountState: {
  user: { encryptedChatV2Enabled?: boolean; hasLegacyChats?: boolean } | null;
  refreshUser: jest.Mock<Promise<void>, []>;
  isEncryptedChatWalletSupported: boolean;
  hasResolvedAuth: boolean;
  isAuthenticated: boolean;
  isWalletAutoConnecting: boolean;
  canSignAuthenticatedRequests: boolean;
};

jest.mock('@/providers/AccountProvider', () => ({ useAccount: () => mockAccountState }));

jest.mock('@/utils/pendingPromptRequests', () => ({ loadPendingPromptRequests: async () => [] }));

jest.mock('@/constants/api', () => ({
  buildTeeEnclaveUrl: jest.fn((path: string) => `https://api.example.com/${path.replace(/^\/+/, '')}`),
}));

jest.mock('@/utils/api', () => ({
  buildAuthMessage: jest.fn((action: string) => `auth:${action}`),
  buildWalletAuthHeaders: jest.fn((_wallet: string, authMessage: string) => ({ 'x-auth-sig': 'sig', 'x-pryv-tee-auth-message': authMessage })),
}));

// A legacy-format keyring with a fixed wallet wrap key, or (mockKeyring.account) one that also
// holds an account key and writes the account format.
const mockKeyring = { account: false };
jest.mock('@/lib/chat/accountKeysClient', () => ({
  getChatKeyring: jest.fn(async ({ userHash }: { userHash: string }) => ({
    userHash,
    walletWrapKey: new Uint8Array(32).fill(7),
    account: mockKeyring.account ? { key: new Uint8Array(32).fill(9), keyEpoch: 1, accountKeyId: 'a'.repeat(32) } : null,
    writeFormat: mockKeyring.account ? 'account' : 'legacy',
  })),
  invalidateChatKeyring: jest.fn(),
  STORAGE_UPGRADED_MESSAGE: 'upgraded',
}));

// In-memory TEE storage with the conditional-write rules (docs/ACCOUNT_KEYS.md section 7). It
// records every route the hook calls and the expectedRevision of every write.
function fakeStorage() {
  const calls: string[] = [];
  const writes: { route: string; expectedRevision?: number }[] = [];
  const deletes: { route: string; body: string; authMessage: string }[] = [];
  const signed: { route: string; body: string; authMessage: string }[] = [];
  const chats = new Map<string, EncryptedChatDocumentV2>();
  const state = { history: null as EncryptedChatHistoryDocumentV2 | null };
  const reply = (status: number, body: unknown) => ({ ok: status < 300, status, text: async () => JSON.stringify(body) });
  const conditional = (current: { revision: number } | null | undefined, body: { expectedRevision?: number; document: { revision: number } }) => {
    const revision = current?.revision ?? 0;
    return (body.expectedRevision !== undefined && body.expectedRevision !== revision) || body.document.revision <= revision
      ? reply(409, { error: 'This document changed.', code: 'REVISION_CONFLICT', currentRevision: revision })
      : null;
  };
  const fetch = jest.fn(async (input: string, init?: { method?: string; body?: string; headers?: Record<string, string> }) => {
    const url = new URL(input);
    const route = `${init?.method ?? 'GET'} ${url.pathname}`;
    calls.push(route);
    const body = init?.body ? JSON.parse(init.body) : null;
    if (route.startsWith('PUT ')) writes.push({ route, expectedRevision: body.expectedRevision });
    if (route.startsWith('DELETE ')) deletes.push({ route, body: init?.body ?? '', authMessage: init?.headers?.['x-pryv-tee-auth-message'] ?? '' });
    if (route.startsWith('PUT ') || route.startsWith('POST ')) signed.push({ route, body: init?.body ?? '', authMessage: init?.headers?.['x-pryv-tee-auth-message'] ?? '' });
    switch (route) {
      case 'POST /v2/chat-mode/activate':
        return reply(200, { ok: true });
      case 'GET /v2/chat-history':
        return state.history ? reply(200, { document: state.history }) : reply(404, {});
      case 'PUT /v2/chat-history': {
        const refused = conditional(state.history, body);
        if (refused) return refused;
        state.history = body.document;
        return reply(200, { revision: body.document.revision });
      }
      case 'GET /v2/chat': {
        const document = chats.get(url.searchParams.get('chatId') ?? '');
        return document ? reply(200, { document }) : reply(404, {});
      }
      case 'PUT /v2/chat': {
        const refused = conditional(chats.get(body.chatId), body);
        if (refused) return refused;
        chats.set(body.chatId, body.document);
        return reply(200, { revision: body.document.revision });
      }
      case 'DELETE /chat':
      case 'DELETE /v2/chat':
        chats.delete(body.chatId);
        return reply(200, { chatId: body.chatId, deleted: true });
      case 'DELETE /chats':
      case 'DELETE /v2/chats':
        chats.clear();
        state.history = null;
        return reply(200, { deleted: true });
      default:
        return reply(500, { error: 'unexpected route' });
    }
  });
  return { fetch, calls, writes, deletes, signed, chats, state };
}

async function render() {
  let latest: UseChatHistoryReturn | null = null;
  function Harness() {
    latest = useChatHistory(USER, { walletAddress: '0xabc', signMessage: async () => `0x${'11'.repeat(65)}` });
    return null;
  }
  await act(async () => {
    renderer.create(<Harness />);
  });
  return () => latest!;
}

const message = (id: string, role: 'user' | 'assistant', content: string, createdAt: number, metadata?: Record<string, unknown>): ChatMessage =>
  ({ id, role, content, createdAt, ...(metadata ? { metadata } : {}) });
const savedIds = (storage: ReturnType<typeof fakeStorage>, chatId: string) =>
  decryptChatDocument(storage.chats.get(chatId)!, WRAP_KEY, chatId).messages.map((saved) => `${saved.id}:${saved.content}`);

describe('chat storage never keeps an incomplete reply', () => {
  const savedFetch = global.fetch;
  const savedRequired = process.env.EXPO_PUBLIC_REQUIRE_VERIFIED_INFERENCE;
  let storage: ReturnType<typeof fakeStorage>;

  beforeEach(() => {
    delete process.env.EXPO_PUBLIC_REQUIRE_VERIFIED_INFERENCE;
    storage = fakeStorage();
    global.fetch = storage.fetch as unknown as typeof global.fetch;
    mockAccountState = {
      user: { encryptedChatV2Enabled: true },
      refreshUser: jest.fn(async () => undefined),
      isEncryptedChatWalletSupported: true,
      hasResolvedAuth: true,
      isAuthenticated: true,
      isWalletAutoConnecting: false,
      canSignAuthenticatedRequests: true,
    };
  });

  afterEach(() => {
    global.fetch = savedFetch;
    if (savedRequired === undefined) delete process.env.EXPO_PUBLIC_REQUIRE_VERIFIED_INFERENCE;
    else process.env.EXPO_PUBLIC_REQUIRE_VERIFIED_INFERENCE = savedRequired;
  });

  const half = message('a1', 'assistant', 'Half an answer', 2, { incomplete: true, localOnly: true });

  it('drops incomplete and local-only messages from the next snapshot', async () => {
    const history = await render();
    await act(() =>
      history().saveEncryptedChatSnapshot({
        userId: USER,
        chatId: 'chat-1',
        baseMessages: [message('u1', 'user', 'Question A', 1), half, message('n1', 'assistant', 'Note', 3, { localOnly: true })],
        submittedUserMessage: message('u2', 'user', 'Question B', 4),
        completedAssistantMessage: message('a2', 'assistant', 'Answer B', 5),
      })
    );
    expect(savedIds(storage, 'chat-1')).toEqual(['u1:Question A', 'u2:Question B', 'a2:Answer B']);
  });

  it('drops them from message-list saves such as branches', async () => {
    const history = await render();
    await act(() =>
      history().saveEncryptedChatSnapshot({
        userId: USER,
        chatId: 'branch-1',
        messages: [message('u1', 'user', 'Question A', 1), half, message('u2', 'user', 'Question B', 3)],
        parentChatId: 'chat-1',
        branchedFromMessageId: 'u2',
      })
    );
    expect(savedIds(storage, 'branch-1')).toEqual(['u1:Question A', 'u2:Question B']);
  });

  it('never saves an incomplete reply handed in as the completed one', async () => {
    const history = await render();
    await act(() =>
      history().saveEncryptedChatSnapshot({
        userId: USER,
        chatId: 'chat-2',
        messages: [message('u1', 'user', 'Question A', 1), half],
        submittedUserMessage: message('u1', 'user', 'Question A', 1),
        completedAssistantMessage: half,
      })
    );
    expect(savedIds(storage, 'chat-2')).toEqual(['u1:Question A']);
  });

  describe('in verified-only builds', () => {
    beforeEach(() => {
      process.env.EXPO_PUBLIC_REQUIRE_VERIFIED_INFERENCE = 'true';
      mockAccountState.user = { encryptedChatV2Enabled: false, hasLegacyChats: false };
      // Like the real account refresh: the server flag is on after activation.
      mockAccountState.refreshUser.mockImplementation(async () => {
        mockAccountState.user = { encryptedChatV2Enabled: true };
      });
    });

    it('activates encrypted chat V2 when history loads and never reads legacy chats', async () => {
      const history = await render();
      expect(history().encryptedChatV2Enabled).toBe(true);
      await act(() => history().fetchChatHistory(USER));
      await act(async () => {
        await history().fetchChat(USER, 'missing-chat');
      });
      expect(storage.calls).toEqual([
        'POST /v2/chat-mode/activate',
        'GET /v2/chat-history',
        'GET /v2/chat',
        'GET /v2/chat',
      ]);
      expect(mockAccountState.refreshUser).toHaveBeenCalled();
    });

    it('does not activate while /user reports legacy chats, or says nothing about them', async () => {
      for (const user of [{ encryptedChatV2Enabled: false }, { encryptedChatV2Enabled: false, hasLegacyChats: true }]) {
        mockAccountState.user = user;
        const history = await render();
        await act(async () => {
          await history().fetchChatHistory(USER).catch(() => undefined);
        });
        expect(history().error).toMatch(/standard build/);
      }
      expect(storage.calls).toEqual([]);
      expect(mockAccountState.refreshUser).not.toHaveBeenCalled();
    });

    it('signs the activation over its exact body, with the auth in headers', async () => {
      const history = await render();
      await act(() => history().fetchChatHistory(USER));
      const [activation] = storage.signed;
      expect(activation.route).toBe('POST /v2/chat-mode/activate');
      expect(activation.body).toBe(JSON.stringify({ userId: USER }));
      expect(activation.authMessage).toBe(`auth:chat_mode_activate | body=${bytesToHex(sha256(utf8ToBytes(activation.body)))}`);
    });

    it('loads an empty V2 history, as after deleting every chat, without any legacy read', async () => {
      mockAccountState.user = { encryptedChatV2Enabled: true };
      const history = await render();
      await act(async () => {
        await history().fetchChatHistory(USER, { force: true });
      });
      await act(async () => {
        expect(await history().fetchChat(USER, 'missing-chat')).toBeNull();
      });
      expect(history().chatHistory).toEqual([]);
      expect(storage.calls).toEqual(['GET /v2/chat-history', 'GET /v2/chat', 'GET /v2/chat']);
    });

    it('deletes only through the body-bound V2 routes, never the legacy ones', async () => {
      mockAccountState.user = { encryptedChatV2Enabled: true };
      const history = await render();
      await act(() => history().deleteChat(USER, 'chat-1'));
      await act(() => history().deleteAllChats(USER));
      expect(storage.calls.filter((call) => call.startsWith('DELETE'))).toEqual(['DELETE /v2/chat', 'DELETE /v2/chats']);
      expect(storage.calls.some((call) => / \/chats?(-history)?$/.test(call))).toBe(false);
    });
  });
});

describe('encrypted chat saves (docs/ACCOUNT_KEYS.md section 11)', () => {
  const savedFetch = global.fetch;
  let storage: ReturnType<typeof fakeStorage>;
  const chatId = 'chat-loaded';
  const stored = (revision: number, messages: PlainChatDocumentV2['messages']) =>
    encryptChatDocument({ chatId, revision, createdAt: 1, updatedAt: 1, messages, userWrapKey: WRAP_KEY });
  const historyWith = (revision: number, ids: string[]) =>
    encryptChatHistoryDocument({
      revision,
      createdAt: 1,
      updatedAt: 1,
      items: ids.map((id) => ({ id, title: id, createdAt: 1, updatedAt: 1, isPinned: false, pinnedAt: null })),
      userWrapKey: WRAP_KEY,
    });

  beforeEach(() => {
    delete process.env.EXPO_PUBLIC_REQUIRE_VERIFIED_INFERENCE;
    storage = fakeStorage();
    global.fetch = storage.fetch as unknown as typeof global.fetch;
    mockAccountState = {
      user: { encryptedChatV2Enabled: true },
      refreshUser: jest.fn(async () => undefined),
      isEncryptedChatWalletSupported: true,
      hasResolvedAuth: true,
      isAuthenticated: true,
      isWalletAutoConnecting: false,
      canSignAuthenticatedRequests: true,
    };
  });

  afterEach(() => {
    global.fetch = savedFetch;
  });

  it('writes conditionally on the loaded revision and merges a save from another device by message id', async () => {
    storage.chats.set(chatId, stored(1, [message('u1', 'user', 'Question 1', 10), message('a1', 'assistant', 'Answer 1', 20)]));
    storage.state.history = historyWith(1, [chatId]);
    const history = await render();
    await act(async () => {
      await history().fetchChat(USER, chatId);
    });
    // Another device saves first.
    storage.chats.set(chatId, stored(2, [
      message('u1', 'user', 'Question 1', 10), message('a1', 'assistant', 'Answer 1', 20),
      message('u-other', 'user', 'From the laptop', 30), message('a-other', 'assistant', 'Laptop answer', 40),
    ]));
    const base = [message('u1', 'user', 'Question 1', 10), message('a1', 'assistant', 'Answer 1', 20)];
    await act(() =>
      history().saveEncryptedChatSnapshot({
        userId: USER, chatId, baseMessages: base,
        submittedUserMessage: message('u2', 'user', 'Question 2', 50),
        completedAssistantMessage: message('a2', 'assistant', 'Answer 2', 60),
      })
    );
    expect(storage.writes.filter((write) => write.route === 'PUT /v2/chat').map((write) => write.expectedRevision)).toEqual([1, 2]);
    expect(storage.chats.get(chatId)?.revision).toBe(3);
    expect(savedIds(storage, chatId)).toEqual([
      'u1:Question 1', 'a1:Answer 1', 'u-other:From the laptop', 'a-other:Laptop answer', 'u2:Question 2', 'a2:Answer 2',
    ]);

    // The loaded revision advances past the merge. The laptop's messages, which this session does
    // not show, are carried into the next save, which needs no conflict to keep them.
    await act(() =>
      history().saveEncryptedChatSnapshot({
        userId: USER, chatId, baseMessages: [...base, message('u2', 'user', 'Question 2', 50), message('a2', 'assistant', 'Answer 2', 60)],
        submittedUserMessage: message('u3', 'user', 'Question 3', 70),
        completedAssistantMessage: message('a3', 'assistant', 'Answer 3', 80),
      })
    );
    expect(savedIds(storage, chatId)).toEqual([
      'u1:Question 1', 'a1:Answer 1', 'u-other:From the laptop', 'a-other:Laptop answer', 'u2:Question 2', 'a2:Answer 2',
      'u3:Question 3', 'a3:Answer 3',
    ]);
    expect(storage.writes.filter((write) => write.route === 'PUT /v2/chat').map((write) => write.expectedRevision)).toEqual([1, 2, 3]);
    // Every history write was conditional on a fresh read.
    expect(storage.writes.filter((write) => write.route === 'PUT /v2/chat-history').map((write) => write.expectedRevision)).toEqual([1, 2]);
  });

  it('never merges back a message this session edited away, even after a genuine conflict', async () => {
    storage.chats.set(chatId, stored(1, [message('u1', 'user', 'My salary is 95k', 10), message('a1', 'assistant', 'Answer 1', 20)]));
    storage.state.history = historyWith(1, [chatId]);
    const history = await render();
    await act(async () => {
      await history().fetchChat(USER, chatId);
    });
    // Another device adds a message; this session edits u1 away (and with it a1).
    storage.chats.set(chatId, stored(2, [message('u1', 'user', 'My salary is 95k', 10), message('a1', 'assistant', 'Answer 1', 20), message('ux', 'user', 'From the laptop', 25)]));
    await act(() =>
      history().saveEncryptedChatSnapshot({
        userId: USER, chatId, baseMessages: [],
        submittedUserMessage: message('u2', 'user', 'A salary in this range', 30),
        completedAssistantMessage: message('a2', 'assistant', 'Answer 2', 40),
      })
    );
    expect(savedIds(storage, chatId)).toEqual(['ux:From the laptop', 'u2:A salary in this range', 'a2:Answer 2']);
  });

  it('keeps the turns that an edited question replaces until it has a complete answer', async () => {
    const history = await render();
    const save = (input: Partial<SaveEncryptedChatSnapshotInput>) => act(() => history().saveEncryptedChatSnapshot({ userId: USER, chatId: 'chat-1', ...input }));
    const turn = (id: string, createdAt: number) => message(id, id.startsWith('u') ? 'user' : 'assistant', id, createdAt);
    const ids = () => savedIds(storage, 'chat-1').map((saved) => saved.split(':')[0]);
    await save({ messages: [turn('u1', 1), turn('a1', 2), turn('u2', 3), turn('a2', 4)] });
    // Stopped before the first word, and after some words.
    const half = { ...turn('a3', 6), metadata: { stoppedEarly: true } };
    await save({ messages: [turn('u3', 5)], onlyAdds: true });
    await save({ baseMessages: [], submittedUserMessage: turn('u3', 5), completedAssistantMessage: half, onlyAdds: true });
    expect(ids()).toEqual(['u1', 'a1', 'u2', 'a2']);
    await save({ baseMessages: [turn('u3', 5), half], submittedUserMessage: turn('u4', 7), completedAssistantMessage: turn('a4', 8), onlyAdds: false });
    expect(ids()).toEqual(['u3', 'a3', 'u4', 'a4']);
    // Without an edit, a stopped answer is saved as before.
    await save({ baseMessages: [turn('u3', 5), half, turn('u4', 7), turn('a4', 8)], submittedUserMessage: turn('u5', 9), completedAssistantMessage: turn('a5', 10), onlyAdds: true });
    expect(ids()).toEqual(['u3', 'a3', 'u4', 'a4', 'u5', 'a5']);
  });

  it('merges nothing when the copy read after a 409 is not newer than the loaded one', async () => {
    storage.chats.set(chatId, stored(1, [message('u1', 'user', 'Question 1', 10), message('a1', 'assistant', 'Answer 1', 20)]));
    storage.state.history = historyWith(1, [chatId]);
    const history = await render();
    await act(async () => {
      await history().fetchChat(USER, chatId);
    });
    // A 409 that storage did not mean (forged, or a stale cache): the fresh read is still revision 1.
    storage.fetch.mockImplementationOnce(async () => ({
      ok: false, status: 409, text: async () => JSON.stringify({ error: 'This document changed.', code: 'REVISION_CONFLICT', currentRevision: 1 }),
    }));
    await expect(
      history().saveEncryptedChatSnapshot({
        userId: USER, chatId, baseMessages: [],
        submittedUserMessage: message('u2', 'user', 'Edited question', 30),
        completedAssistantMessage: message('a2', 'assistant', 'Answer 2', 40),
      })
    ).rejects.toThrow(/older copy/);
    expect(savedIds(storage, chatId)).toEqual(['u1:Question 1', 'a1:Answer 1']);
  });

  it('refuses a wallet-format copy of a chat this session saw in account format', async () => {
    mockKeyring.account = true;
    try {
      const accountKeyring = {
        userHash: USER, walletWrapKey: WRAP_KEY, account: { key: new Uint8Array(32).fill(9), keyEpoch: 1, accountKeyId: 'a'.repeat(32) }, writeFormat: 'account' as const,
      };
      storage.chats.set(chatId, encryptChatDocument({ chatId, revision: 1, createdAt: 1, updatedAt: 1, messages: [message('u1', 'user', 'Question 1', 10)], userWrapKey: accountKeyring }));
      storage.state.history = encryptChatHistoryDocument({ revision: 1, createdAt: 1, updatedAt: 1, items: [], userWrapKey: accountKeyring });
      const history = await render();
      await act(async () => {
        await history().fetchChat(USER, chatId);
      });
      // Storage now serves an older-format version at a higher revision.
      storage.chats.set(chatId, stored(2, [message('u1', 'user', 'Question 1', 10)]));
      await expect(
        history().saveEncryptedChatSnapshot({
          userId: USER, chatId, baseMessages: [message('u1', 'user', 'Question 1', 10)],
          submittedUserMessage: message('u2', 'user', 'Question 2', 30),
          completedAssistantMessage: message('a2', 'assistant', 'Answer 2', 40),
        })
      ).rejects.toThrow(/wallet format/);
      expect(storage.writes.filter((write) => write.route === 'PUT /v2/chat')).toHaveLength(1);
    } finally {
      mockKeyring.account = false;
    }
  });

  it('signs every chat and history write over its exact body, with no auth inside it', async () => {
    const history = await render();
    await act(() => history().saveEncryptedChatSnapshot({ userId: USER, chatId: 'chat-signed', messages: [message('u1', 'user', 'Question 1', 10)] }));
    const [chatWrite, historyWrite] = storage.signed;
    expect(chatWrite.route).toBe('PUT /v2/chat');
    expect(Object.keys(JSON.parse(chatWrite.body)).sort()).toEqual(['chatId', 'document', 'expectedRevision', 'userId']);
    expect(chatWrite.authMessage).toBe(`auth:chat_write | body=${bytesToHex(sha256(utf8ToBytes(chatWrite.body)))}`);
    expect(historyWrite.route).toBe('PUT /v2/chat-history');
    expect(Object.keys(JSON.parse(historyWrite.body)).sort()).toEqual(['document', 'expectedRevision', 'userId']);
    expect(historyWrite.authMessage).toBe(`auth:chat_history_write | body=${bytesToHex(sha256(utf8ToBytes(historyWrite.body)))}`);
  });

  it('reads and migrates nothing legacy while the user record is unavailable', async () => {
    // The TEE answers 503 when it cannot read the user record: the account is not "no user".
    mockAccountState = { ...mockAccountState, user: null };
    const history = await render();
    await act(async () => {
      await history().fetchChatHistory(USER).catch(() => undefined);
    });
    expect(history().error).toMatch(/Account details are unavailable/);
    expect(storage.calls.filter((call) => !call.includes('/v2/'))).toEqual([]);
    expect(storage.writes).toEqual([]);
  });

  it('loads encrypted history on retry when the user record arrives while fetchChatHistory is in flight', async () => {
    storage.state.history = historyWith(1, ['chat-cold-start']);
    mockAccountState = { ...mockAccountState, user: null };
    let latest!: UseChatHistoryReturn;
    function Harness(_props: { step: number }) {
      latest = useChatHistory(USER, { walletAddress: '0xabc', signMessage: async () => 'sig' });
      return null;
    }
    let tree!: renderer.ReactTestRenderer;
    await act(async () => {
      tree = renderer.create(<Harness step={1} />);
    });

    let pendingFetch!: Promise<void>;
    await act(async () => {
      pendingFetch = latest.fetchChatHistory(USER, { force: true });
      await Promise.resolve();
    });

    // GET /user finishes while fetchChatHistory is waiting for its next retry.
    mockAccountState = { ...mockAccountState, user: { encryptedChatV2Enabled: true, hasLegacyChats: false } };
    await act(async () => {
      tree.update(<Harness step={2} />);
    });
    await act(async () => {
      await pendingFetch;
    });

    expect(latest.error).toBeNull();
    expect(latest.chatHistory).toEqual([expect.objectContaining({ id: 'chat-cold-start' })]);
  });

  it('skips a save that lands after its chat, or every chat, was deleted', async () => {
    storage.chats.set(chatId, stored(1, [message('u1', 'user', 'Question 1', 10)]));
    storage.state.history = historyWith(1, [chatId, 'chat-other']);
    const history = await render();
    const late = (id: string, startedAt: number) =>
      act(() =>
        history().saveEncryptedChatSnapshot({
          userId: USER, chatId: id, baseMessages: [message('u1', 'user', 'Question 1', 10)],
          submittedUserMessage: message('u2', 'user', 'Follow-up', startedAt),
          completedAssistantMessage: message('a2', 'assistant', 'Answer 2', startedAt + 1),
        })
      );
    await act(() => history().deleteChat(USER, chatId));
    const writesAfterDelete = storage.writes.length;
    await late(chatId, Date.now());
    expect(storage.writes).toHaveLength(writesAfterDelete);

    const startedBeforeDeleteAll = Date.now() - 1000;
    await act(() => history().deleteAllChats(USER));
    await late('chat-other', startedBeforeDeleteAll);
    expect(storage.writes).toHaveLength(writesAfterDelete);
    expect(storage.chats.size).toBe(0);
    // A prompt sent after the delete saves as usual.
    await late('chat-new', Date.now() + 10);
    expect(storage.chats.has('chat-new')).toBe(true);
  });

  it('writes a new chat, a branch for example, with expectedRevision 0 and continues from its revision', async () => {
    const history = await render();
    const save = (messages: ChatMessage[]) =>
      act(() => history().saveEncryptedChatSnapshot({ userId: USER, chatId: 'branch-2', messages, parentChatId: chatId, branchedFromMessageId: 'u1' }));
    await save([message('u1', 'user', 'Question 1', 10)]);
    await save([message('u1', 'user', 'Question 1', 10), message('u2', 'user', 'Question 2', 20)]);
    expect(storage.writes.filter((write) => write.route === 'PUT /v2/chat').map((write) => write.expectedRevision)).toEqual([0, 1]);
    expect(storage.writes.filter((write) => write.route === 'PUT /v2/chat-history').map((write) => write.expectedRevision)).toEqual([0, 1]);
    expect(decryptChatDocument(storage.chats.get('branch-2')!, WRAP_KEY, 'branch-2')).toMatchObject({ parentChatId: chatId, branchedFromMessageId: 'u1' });
  });

  const boundTo = (action: string, body: string) => `auth:${action} | body=${bytesToHex(sha256(utf8ToBytes(body)))}`;

  it('deletes a V2 chat with a body-bound DELETE /v2/chat, then drops it from the history conditionally', async () => {
    storage.chats.set(chatId, stored(1, [message('u1', 'user', 'Question 1', 10)]));
    storage.state.history = historyWith(4, [chatId, 'chat-kept']);
    const history = await render();
    await act(() => history().deleteChat(USER, chatId));
    expect(storage.calls).toEqual(['DELETE /v2/chat', 'GET /v2/chat-history', 'PUT /v2/chat-history']);
    // Exactly the signed bytes: the target and nothing else.
    const [sent] = storage.deletes;
    expect(sent.body).toBe(JSON.stringify({ userId: USER, chatId }));
    expect(sent.authMessage).toBe(boundTo('chat_delete_v2', sent.body));
    expect(storage.writes).toEqual([{ route: 'PUT /v2/chat-history', expectedRevision: 4 }]);
    expect(decryptChatHistoryDocument(storage.state.history!, WRAP_KEY).items.map((item) => item.id)).toEqual(['chat-kept']);
  });

  it('does not list a deleted chat again from a history read before the deletion', async () => {
    storage.state.history = historyWith(4, [chatId, 'chat-kept']);
    const history = await render();
    await act(() => history().deleteChat(USER, chatId));
    storage.state.history = historyWith(4, [chatId, 'chat-kept']);
    await act(() => history().fetchChatHistory(USER, { force: true }));
    expect(history().chatHistory.map((chat) => chat.id)).toEqual(['chat-kept']);
  });

  it('deletes every V2 chat with a body-bound DELETE /v2/chats, and the next save starts a new history', async () => {
    storage.chats.set(chatId, stored(1, [message('u1', 'user', 'Question 1', 10)]));
    storage.state.history = historyWith(4, [chatId]);
    const history = await render();
    await act(async () => {
      await history().fetchChat(USER, chatId);
    });
    await act(() => history().deleteAllChats(USER));
    const [sent] = storage.deletes;
    expect(sent).toEqual({ route: 'DELETE /v2/chats', body: JSON.stringify({ userId: USER }), authMessage: boundTo('chats_delete_v2', JSON.stringify({ userId: USER })) });
    expect(history().chatHistory).toEqual([]);

    await act(() =>
      history().saveEncryptedChatSnapshot({ userId: USER, chatId, messages: [message('u9', 'user', 'Fresh start', Date.now() + 1000)] })
    );
    expect(storage.writes.slice(-2)).toEqual([
      { route: 'PUT /v2/chat', expectedRevision: 0 },
      { route: 'PUT /v2/chat-history', expectedRevision: 0 },
    ]);
  });

  it('never uploads again messages from before "Delete all chats", even from the chat still open', async () => {
    storage.chats.set(chatId, stored(1, [message('u1', 'user', 'My salary is 95k, is that fair?', 10), message('a1', 'assistant', 'Answer 1', 20)]));
    storage.state.history = historyWith(1, [chatId]);
    const history = await render();
    await act(async () => {
      await history().fetchChat(USER, chatId);
    });
    await act(() => history().deleteAllChats(USER));
    expect(storage.chats.size).toBe(0);
    // A follow-up in the chat still open: its earlier messages come along as the base.
    const now = Date.now() + 1000;
    await act(() =>
      history().saveEncryptedChatSnapshot({
        userId: USER,
        chatId,
        baseMessages: [message('u1', 'user', 'My salary is 95k, is that fair?', 10), message('a1', 'assistant', 'Answer 1', 20)],
        submittedUserMessage: message('u3', 'user', 'One more question', now),
        completedAssistantMessage: message('a3', 'assistant', 'Answer 3', now + 1),
      })
    );
    expect(savedIds(storage, chatId)).toEqual(['u3:One more question', 'a3:Answer 3']);
    // A message-list save (a branch, say) of only deleted messages saves nothing.
    await act(() =>
      history().saveEncryptedChatSnapshot({ userId: USER, chatId: 'chat-branch', messages: [message('u1', 'user', 'My salary is 95k, is that fair?', 10)] })
    );
    expect(storage.chats.has('chat-branch')).toBe(false);
  });

  it('surfaces a refused V2 delete with its status and code, and keeps the chat', async () => {
    storage.chats.set(chatId, stored(1, [message('u1', 'user', 'Question 1', 10)]));
    storage.fetch.mockImplementationOnce(async () => ({ ok: false, status: 503, text: async () => JSON.stringify({ error: 'Storage is unavailable.', code: 'STORAGE_UNAVAILABLE' }) }));
    const history = await render();
    await expect(history().deleteChat(USER, chatId)).rejects.toMatchObject({ status: 503, code: 'STORAGE_UNAVAILABLE' });
    expect(storage.chats.has(chatId)).toBe(true);
  });

  it('takes only the V2 paths while /user reports the enforced encrypted-only state, even with no V2 history', async () => {
    // Every V2 chat was deleted; pre-V2 plaintext chats may remain, and are never read back in.
    const history = await render();
    await act(async () => {
      await history().fetchChatHistory(USER);
    });
    expect(storage.calls).toContain('GET /v2/chat-history');
    expect(storage.calls.filter((call) => !call.includes('/v2/'))).toEqual([]);
    expect(storage.writes).toEqual([]);
    expect(history().chatHistory).toEqual([]);
  });

  it('refreshes a stale account record when a legacy delete is refused with USE_V2_DELETE', async () => {
    mockAccountState = { ...mockAccountState, user: { encryptedChatV2Enabled: false }, isEncryptedChatWalletSupported: false };
    storage.fetch.mockImplementation(async () => ({
      ok: false,
      status: 409,
      text: async () => JSON.stringify({ error: 'This account stores encrypted chats. Delete them with DELETE /v2/chat or /v2/chats.', code: 'USE_V2_DELETE' }),
    }));
    const history = await render();
    await expect(history().deleteChat(USER, chatId)).rejects.toThrow('This account now stores encrypted chats. Delete again to remove them.');
    await expect(history().deleteAllChats(USER)).rejects.toThrow('This account now stores encrypted chats. Delete again to remove them.');
    expect(mockAccountState.refreshUser).toHaveBeenCalledTimes(2);
  });

  it('reads the recovery-backup export in pages, and starts again when the account changes between pages', async () => {
    const ids = ['c1', 'c2', 'c3'];
    const documents = new Map(
      ids.map((id) => [id, encryptChatDocument({ chatId: id, revision: 1, createdAt: 1, updatedAt: 1, messages: [message(`m-${id}`, 'user', `Chat ${id}`, 1)], userWrapKey: WRAP_KEY })])
    );
    const page = (chatIds: string[], nextCursor: string | null, first: boolean) => ({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({
        format: 'pryv.indexed_encrypted_chat_export.v1',
        version: 1,
        encrypted: true,
        userId: USER,
        history: first ? { cid: 'cid-history', document: historyWith(1, ids) } : null,
        chats: chatIds.map((id) => ({ chatId: id, cid: `cid-${id}`, document: documents.get(id) })),
        missingChatIds: [],
        nextCursor,
      }),
    });
    const changed = { ok: false, status: 409, text: async () => JSON.stringify({ error: 'The account changed during the export.', code: 'EXPORT_CHANGED' }) };
    const answers = [page(['c1', 'c2'], 'page-2', true), changed, page(['c1', 'c2'], 'page-2b', true), page(['c3'], null, false)];
    const queries: Record<string, string>[] = [];
    const base = storage.fetch.getMockImplementation()!;
    storage.fetch.mockImplementation(async (input: string, init?: { method?: string; body?: string; headers?: Record<string, string> }) => {
      const url = new URL(input);
      if (url.pathname !== '/v2/chat-export') return base(input, init);
      queries.push(Object.fromEntries(url.searchParams));
      return answers.shift()!;
    });
    const history = await render();
    await expect(history().createRecoveryBackup(USER)).resolves.toBeTruthy();
    const pageQuery = (cursor?: string) => ({ userId: USER, inventory: 'indexed', limit: '200', ...(cursor ? { cursor } : {}) });
    expect(queries).toEqual([pageQuery(), pageQuery('page-2'), pageQuery(), pageQuery('page-2b')]);

    // Pages that never end (a cursor seen before) are refused, signing no further request.
    queries.length = 0;
    answers.push(page(['c1'], 'loop', true), page(['c2'], 'loop', false), page(['c3'], null, false));
    await expect(history().createRecoveryBackup(USER)).rejects.toThrow('The chat export did not end where it should. Nothing was changed.');
    expect(queries).toEqual([pageQuery(), pageQuery('loop')]);
  });

  it('keeps the legacy delete routes for legacy accounts in default builds', async () => {
    mockAccountState = { ...mockAccountState, user: { encryptedChatV2Enabled: false }, isEncryptedChatWalletSupported: false };
    const history = await render();
    await act(() => history().deleteChat(USER, chatId));
    await act(() => history().deleteAllChats(USER));
    expect(storage.calls).toEqual(['DELETE /chat', 'DELETE /chats']);
  });
});
