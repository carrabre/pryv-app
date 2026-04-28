import { resolveMobileChatReadAuthState } from '@/lib/chat/authReadiness';

const readyInput = {
  encryptedChatV2Enabled: true,
  walletAddress: '0xabc',
  hasSigner: true,
  hasResolvedAuth: true,
  isAuthenticated: true,
  isWalletAutoConnecting: false,
  canSignAuthenticatedRequests: true,
};

describe('mobile chat read auth readiness', () => {
  it('waits while auth or wallet bootstrap is unresolved', () => {
    expect(
      resolveMobileChatReadAuthState({
        ...readyInput,
        walletAddress: undefined,
        hasSigner: false,
        hasResolvedAuth: false,
        canSignAuthenticatedRequests: false,
      })
    ).toEqual({ status: 'pending' });

    expect(
      resolveMobileChatReadAuthState({
        ...readyInput,
        walletAddress: undefined,
        hasSigner: false,
        isWalletAutoConnecting: true,
        canSignAuthenticatedRequests: false,
      })
    ).toEqual({ status: 'pending' });
  });

  it('allows loading when a signing wallet is ready', () => {
    expect(resolveMobileChatReadAuthState(readyInput)).toEqual({ status: 'ready' });
  });

  it('asks encrypted users with only a server session to reconnect the wallet', () => {
    expect(
      resolveMobileChatReadAuthState({
        ...readyInput,
        walletAddress: undefined,
        hasSigner: false,
        canSignAuthenticatedRequests: false,
      })
    ).toEqual({
      status: 'blocked',
      message: 'Reconnect your Pryv thirdweb in-app wallet to decrypt chat messages.',
    });
  });

  it('asks signed-out users to sign in', () => {
    expect(
      resolveMobileChatReadAuthState({
        ...readyInput,
        walletAddress: undefined,
        hasSigner: false,
        isAuthenticated: false,
        canSignAuthenticatedRequests: false,
      })
    ).toEqual({
      status: 'blocked',
      message: 'Sign-in is required to load chat messages.',
    });
  });
});
