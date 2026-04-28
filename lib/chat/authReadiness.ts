export type ChatReadAuthDecision =
  | { status: 'ready' }
  | { status: 'pending' }
  | { status: 'blocked'; message: string };

export type MobileChatReadAuthInput = {
  encryptedChatV2Enabled: boolean;
  walletAddress?: string | null;
  hasSigner: boolean;
  hasResolvedAuth: boolean;
  isAuthenticated: boolean;
  isWalletAutoConnecting: boolean;
  canSignAuthenticatedRequests: boolean;
};

export function resolveMobileChatReadAuthState({
  encryptedChatV2Enabled,
  walletAddress,
  hasSigner,
  hasResolvedAuth,
  isAuthenticated,
  isWalletAutoConnecting,
  canSignAuthenticatedRequests,
}: MobileChatReadAuthInput): ChatReadAuthDecision {
  if (walletAddress && hasSigner && canSignAuthenticatedRequests) {
    return { status: 'ready' };
  }

  if (!hasResolvedAuth || isWalletAutoConnecting) {
    return { status: 'pending' };
  }

  if (isAuthenticated) {
    return {
      status: 'blocked',
      message: encryptedChatV2Enabled
        ? 'Reconnect your Pryv thirdweb in-app wallet to decrypt chat messages.'
        : 'Reconnect your wallet to load chat messages.',
    };
  }

  return {
    status: 'blocked',
    message: 'Sign-in is required to load chat messages.',
  };
}
