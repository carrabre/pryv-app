import type { AccountKeyMaterial } from './encryptedV2';
import { higherPin, type DeviceKeyStore, type EpochPin } from './accountKeys';

// Web has no device-bound native keystore. The account key and the epoch pin live only in this
// page session.
const records = new Map<string, AccountKeyMaterial>();
const pins = new Map<string, EpochPin>();

// Wallet pins (see deviceKeyStore.native.ts), in page memory only.
export type WalletPin = { userHash: string; pin: EpochPin | null };
const walletPins = new Map<string, WalletPin>();
export const walletPinId = (walletAddress: string) => walletAddress.trim().toLowerCase();

export async function loadWalletPin(walletAddress: string): Promise<WalletPin | null> {
  return walletPins.get(walletPinId(walletAddress)) ?? null;
}

export async function bindWalletPin(walletAddress: string, value: WalletPin) {
  walletPins.set(walletPinId(walletAddress), value);
}

/** The wallet pins bound to this userHash, as [wallet id, pin] pairs. */
export async function walletPinsFor(userHash: string): Promise<[string, WalletPin][]> {
  return [...walletPins].filter(([, value]) => value.userHash === userHash.toLowerCase());
}

export const deviceKeyStore: Required<DeviceKeyStore> = {
  async load(userHash) {
    const record = records.get(userHash);
    return record ? { ...record, key: record.key.slice() } : null;
  },
  async save(userHash, account) {
    records.set(userHash, { ...account, key: account.key.slice() });
  },
  async clear(userHash) {
    records.get(userHash)?.key.fill(0);
    records.delete(userHash);
  },
  /** The higher of the device pin and the pins of the wallets bound to this userHash. */
  async loadPin(userHash) {
    const walletPin = (await walletPinsFor(userHash)).reduce<EpochPin | null>((pin, [, value]) => higherPin(pin, value.pin), null);
    return higherPin(pins.get(userHash) ?? null, walletPin);
  },
  async savePin(userHash, pin) {
    if (pin) pins.set(userHash, pin);
    else pins.delete(userHash);
    for (const [id, value] of walletPins) if (value.userHash === userHash) walletPins.set(id, { userHash, pin });
  },
};
