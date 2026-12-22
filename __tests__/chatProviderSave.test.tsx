import React from 'react';
import renderer, { act } from 'react-test-renderer';
import { StorageApiError } from '@/lib/chat/accountKeys';
import { CHAT_SAVE_FAILED } from '@/utils/promptFailure';

const USER = 'a'.repeat(64);
const mockSave = jest.fn();
const mockUpsertLocalChat = jest.fn();
let mockOnFinish: (message: unknown, info: unknown) => Promise<void>;
let mockStored: any[] = [];
jest.mock('@react-native-async-storage/async-storage', () => ({ __esModule: true, default: {} }));
jest.mock('@/providers/AccountProvider', () => ({ useAccount: () => ({ account: { address: '0xabc' }, userHash: 'a'.repeat(64), canSignAuthenticatedRequests: true }) }));
jest.mock('@/providers/ChatHistoryProvider', () => {
  const history = {
    chatHistory: [{ id: 'stored-chat' }], encryptedChatV2Enabled: true, cacheChatPiiParameters: () => {}, cacheMessagePiiSegments: () => {},
    upsertLocalChat: (chat: unknown) => mockUpsertLocalChat(chat), saveEncryptedChatSnapshot: (snapshot: unknown) => mockSave(snapshot),
  };
  return { useChatHistoryContext: () => history };
});
jest.mock('@/hooks/useChat', () => ({ useChat: (options: any) => { mockOnFinish = options.onFinish; return { messages: [], status: 'ready', chatId: 'chat-1' }; } }));
jest.mock('@/utils/pendingPromptRequests', () => ({
  ...jest.requireActual('@/utils/pendingPromptRequests'),
  loadPendingPromptRequests: async () => mockStored,
  patchPendingPromptRequest: async (_user: string, id: string, patch: object) => (mockStored = mockStored.map((r) => (r.requestId === id ? { ...r, ...patch } : r))),
  removePendingPromptRequest: async (_user: string, id: string) => (mockStored = mockStored.filter((r) => r.requestId !== id)),
}));

// eslint-disable-next-line import/first
import { ChatProvider } from '@/providers/ChatProvider';

const finish = async (metadata?: object) => {
  await act(async () => { renderer.create(<ChatProvider>{null}</ChatProvider>); });
  await act(async () => {
    const done = mockOnFinish({ id: 'a1', role: 'assistant', content: 'answer', createdAt: 2, metadata }, { chatId: 'chat-1', requestId: 'req-1', submittedUserMessage: { id: 'u1', role: 'user', content: 'question', createdAt: 1 }, baseMessages: [] });
    await jest.advanceTimersByTimeAsync(10_000);
    await done;
  });
};
beforeEach(() => {
  jest.useFakeTimers();
  mockSave.mockReset();
  mockUpsertLocalChat.mockReset();
  mockStored = [{ requestId: 'req-1', userId: USER, chatId: 'chat-1', title: 'question', status: 'accepted', startedAt: 1, updatedAt: 1 }];
});
afterEach(() => jest.useRealTimers());

it('saves a finished answer again after a storage error', async () => {
  mockSave.mockRejectedValueOnce(new StorageApiError('Encrypted storage is unavailable.', 503, null));
  await finish();
  expect(mockSave).toHaveBeenCalledTimes(2);
  expect(mockSave).toHaveBeenLastCalledWith(expect.objectContaining({ title: 'question' }));
  expect(mockStored).toEqual([]);
});

it('keeps the pending request when the answer cannot be saved', async () => {
  mockSave.mockRejectedValue(new StorageApiError('Encrypted storage is unavailable.', 503, null));
  await finish();
  expect(mockSave).toHaveBeenCalledTimes(3);
  expect(mockStored).toEqual([expect.objectContaining({ status: 'failed', errorInfo: expect.objectContaining({ code: CHAT_SAVE_FAILED }) })]);
});

it('lets a stopped answer add to the stored chat, never delete from it', async () => {
  await finish({ stoppedEarly: true });
  expect(mockSave).toHaveBeenLastCalledWith(expect.objectContaining({ onlyAdds: true }));
  await finish();
  expect(mockSave).toHaveBeenLastCalledWith(expect.objectContaining({ onlyAdds: false }));
});

it('does not repeat a save that was refused', async () => {
  mockSave.mockRejectedValue(new StorageApiError('Forbidden', 403, null));
  await finish();
  expect(mockSave).toHaveBeenCalledTimes(1);
});

it('lists a chat that exists only as a pending request', async () => {
  mockStored.push({ ...mockStored[0], requestId: 'req-2', chatId: 'stored-chat' });
  await act(async () => { renderer.create(<ChatProvider>{null}</ChatProvider>); });
  expect(mockUpsertLocalChat.mock.calls.map(([chat]) => chat)).toEqual([expect.objectContaining({ id: 'chat-1', title: 'question', isPlaceholder: true })]);
});
