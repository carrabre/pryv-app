import type { Wallet } from 'thirdweb/wallets';

export type EncryptedChatWalletLike =
  | Pick<Wallet, 'id'>
  | {
      id?: string | null;
    }
  | null
  | undefined;

export function isEncryptedChatWalletSupported(wallet: EncryptedChatWalletLike): boolean {
  return wallet?.id === 'inApp' || wallet?.id === 'embedded';
}
