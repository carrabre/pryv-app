import { isEncryptedChatWalletSupported } from '@/lib/thirdweb/encryptedChatWallet';

describe('encrypted chat wallet support', () => {
  it('allows thirdweb in-app wallets', () => {
    expect(isEncryptedChatWalletSupported({ id: 'inApp' })).toBe(true);
    expect(isEncryptedChatWalletSupported({ id: 'embedded' })).toBe(true);
  });

  it('rejects non-thirdweb wallets', () => {
    expect(isEncryptedChatWalletSupported({ id: 'io.metamask' })).toBe(false);
    expect(isEncryptedChatWalletSupported({ id: 'walletConnect' })).toBe(false);
  });

  it('rejects missing wallets', () => {
    expect(isEncryptedChatWalletSupported(null)).toBe(false);
    expect(isEncryptedChatWalletSupported(undefined)).toBe(false);
  });
});
