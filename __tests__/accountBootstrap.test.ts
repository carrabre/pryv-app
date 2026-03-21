import { getWalletBootstrapState, hasWalletSigner } from '@/utils/accountBootstrap';

describe('account bootstrap state', () => {
  it('keeps restored sessions in loading until wallet auto-connect settles', () => {
    expect(
      getWalletBootstrapState({
        hasHydratedSession: true,
        hasRestoredAuthenticatedSession: true,
        hasWalletSigner: false,
        hasAutoConnectAttemptFinished: false,
        isAutoConnectInProgress: true,
        isRecoveringStaleSession: false,
      })
    ).toEqual({
      hasResolvedWalletBootstrap: false,
      isWalletAutoConnecting: true,
      shouldRecoverStaleSession: false,
    });
  });

  it('resolves restored sessions once a signer is available', () => {
    expect(
      getWalletBootstrapState({
        hasHydratedSession: true,
        hasRestoredAuthenticatedSession: true,
        hasWalletSigner: true,
        hasAutoConnectAttemptFinished: true,
        isAutoConnectInProgress: false,
        isRecoveringStaleSession: false,
      })
    ).toEqual({
      hasResolvedWalletBootstrap: true,
      isWalletAutoConnecting: false,
      shouldRecoverStaleSession: false,
    });
  });

  it('flags restored sessions for recovery when auto-connect settles without a signer', () => {
    expect(
      getWalletBootstrapState({
        hasHydratedSession: true,
        hasRestoredAuthenticatedSession: true,
        hasWalletSigner: false,
        hasAutoConnectAttemptFinished: true,
        isAutoConnectInProgress: false,
        isRecoveringStaleSession: false,
      })
    ).toEqual({
      hasResolvedWalletBootstrap: false,
      isWalletAutoConnecting: false,
      shouldRecoverStaleSession: true,
    });
  });

  it('does not wait on wallet bootstrap when no cached authenticated session was restored', () => {
    expect(
      getWalletBootstrapState({
        hasHydratedSession: true,
        hasRestoredAuthenticatedSession: false,
        hasWalletSigner: false,
        hasAutoConnectAttemptFinished: false,
        isAutoConnectInProgress: true,
        isRecoveringStaleSession: false,
      })
    ).toEqual({
      hasResolvedWalletBootstrap: true,
      isWalletAutoConnecting: false,
      shouldRecoverStaleSession: false,
    });
  });

  it('detects wallet signing readiness from address plus signMessage', () => {
    expect(
      hasWalletSigner({
        address: '0xabc',
        signMessage: jest.fn(),
      })
    ).toBe(true);
    expect(
      hasWalletSigner({
        address: '0xabc',
      })
    ).toBe(false);
    expect(
      hasWalletSigner({
        signMessage: jest.fn(),
      })
    ).toBe(false);
  });
});
