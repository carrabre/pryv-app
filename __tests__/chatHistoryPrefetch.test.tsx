import React from 'react';
import renderer, { act } from 'react-test-renderer';

const mockFetchChatHistory = jest.fn(async (_userHash: string) => {});
let mockAccount: Record<string, unknown>;
jest.mock('@/providers/AccountProvider', () => ({ useAccount: () => mockAccount }));
jest.mock('@/hooks/useChatHistory', () => ({ useChatHistory: () => ({ fetchChatHistory: mockFetchChatHistory }) }));

import { ChatHistoryProvider } from '@/providers/ChatHistoryProvider';

it('loads history only once the account record is known, which activation of a new account needs', async () => {
  mockAccount = {
    account: { address: '0xabc', signMessage: async () => 'sig' },
    userHash: 'a'.repeat(64),
    user: null,
    hasResolvedAuth: true,
    isAuthenticated: true,
    isWalletAutoConnecting: false,
    canSignAuthenticatedRequests: true,
  };
  let tree: renderer.ReactTestRenderer;
  await act(async () => {
    tree = renderer.create(<ChatHistoryProvider>{null}</ChatHistoryProvider>);
  });
  expect(mockFetchChatHistory).not.toHaveBeenCalled();
  mockAccount = { ...mockAccount, user: { hasLegacyChats: false } };
  await act(async () => {
    tree.update(<ChatHistoryProvider>{null}</ChatHistoryProvider>);
  });
  expect(mockFetchChatHistory).toHaveBeenCalledTimes(1);
});
