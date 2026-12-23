import React from 'react';
import renderer, { act } from 'react-test-renderer';

import { useChatHistory, type UseChatHistoryReturn } from '@/hooks/useChatHistory';

type MockAccountState = {
  user: { encryptedChatV2Enabled?: boolean } | null;
  refreshUser: jest.Mock<Promise<void>, []>;
  isEncryptedChatWalletSupported: boolean;
  hasResolvedAuth: boolean;
  isAuthenticated: boolean;
  isWalletAutoConnecting: boolean;
  canSignAuthenticatedRequests: boolean;
};

let mockAccountState: MockAccountState;

jest.mock('@/providers/AccountProvider', () => ({
  useAccount: () => mockAccountState,
}));

jest.mock('@/constants/api', () => ({
  buildTeeEnclaveUrl: jest.fn(
    (path: string) => `https://api.example.com/${path.replace(/^\/+/, '')}`
  ),
}));

jest.mock('@/utils/api', () => ({
  buildAuthMessage: jest.fn((action: string) => `auth:${action}`),
  buildWalletAuthHeaders: jest.fn(() => ({ 'x-auth-sig': 'sig' })),
}));

jest.mock('@/utils/pendingPromptRequests', () => ({ loadPendingPromptRequests: async () => [] }));

async function renderUseChatHistory(options?: {
  walletAddress?: string;
  hasSigner?: boolean;
}): Promise<UseChatHistoryReturn> {
  let latest: UseChatHistoryReturn | null = null;

  function Harness() {
    latest = useChatHistory('user-hash-1234567890', {
      walletAddress: options?.walletAddress,
      signMessage: options?.hasSigner ? async () => `0x${'11'.repeat(65)}` : undefined,
    });
    return null;
  }

  await act(async () => {
    renderer.create(<Harness />);
  });

  if (!latest) {
    throw new Error('useChatHistory did not initialize');
  }

  return latest;
}

describe('useChatHistory encrypted mode readiness', () => {
  beforeEach(() => {
    mockAccountState = {
      user: { encryptedChatV2Enabled: false },
      refreshUser: jest.fn(async () => undefined),
      isEncryptedChatWalletSupported: true,
      hasResolvedAuth: true,
      isAuthenticated: true,
      isWalletAutoConnecting: false,
      canSignAuthenticatedRequests: true,
    };
  });

  it('enables encrypted chat v2 for wallet-ready mobile sessions before server activation', async () => {
    const history = await renderUseChatHistory({
      walletAddress: '0xabc',
      hasSigner: true,
    });

    expect(history.encryptedChatV2Enabled).toBe(true);
  });

  it('does not enable encrypted chat v2 before wallet signing is ready', async () => {
    const history = await renderUseChatHistory({
      walletAddress: '0xabc',
      hasSigner: false,
    });

    expect(history.encryptedChatV2Enabled).toBe(false);
  });

  it('keeps loaded chats visible when fetchChatHistory fails offline', async () => {
    const originalFetch = global.fetch;
    global.fetch = jest.fn().mockRejectedValue(new Error('Network request failed')) as unknown as typeof fetch;
    let latest: UseChatHistoryReturn | null = null;
    function Harness() {
      latest = useChatHistory('user-hash-1234567890', {
        walletAddress: '0xabc',
        signMessage: async () => `0x${'11'.repeat(65)}`,
      });
      return null;
    }

    try {
      await act(async () => {
        renderer.create(<Harness />);
      });
      await act(async () => {
        latest!.upsertLocalChat({
          id: 'chat-offline-1',
          title: 'Loaded before going offline',
          createdAt: 1000,
          updatedAt: 1000,
        });
      });
      expect(latest!.chatHistory).toHaveLength(1);

      let caught: unknown;
      await act(async () => {
        try {
          await latest!.fetchChatHistory('user-hash-1234567890');
        } catch (err) {
          caught = err;
        }
      });

      expect(caught).toBeInstanceOf(Error);
      expect(latest!.chatHistory).toEqual([
        expect.objectContaining({ id: 'chat-offline-1', title: 'Loaded before going offline' }),
      ]);
    } finally {
      global.fetch = originalFetch;
    }
  });
});
