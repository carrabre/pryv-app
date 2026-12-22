import { sha256 } from '@noble/hashes/sha2';
import { bytesToHex, hexToBytes, utf8ToBytes } from '@noble/hashes/utils';
import * as SecureStore from 'expo-secure-store';
import { higherPin, type DeviceKeyStore, type EpochPin } from './accountKeys';

// The device copy of the account key and the epoch pin (docs/ACCOUNT_KEYS.md: "Mobile stores AK
// with its identifiers, and the pin, in SecureStore"). Device-only Keychain class on iOS,
// Keystore on Android.
const OPTIONS = {
  keychainService: 'pryv.account-keys.v1',
  keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
};

function accountId(userHash: string) {
  if (!/^[0-9a-f]{64}$/i.test(userHash)) throw new Error('Invalid account identifier.');
  return userHash.toLowerCase();
}

const itemKey = (userHash: string) => `accountKey.${accountId(userHash)}`;
const pinKey = (userHash: string) => `epochPin.${accountId(userHash)}`;

// Pins read or written in this process. A pin that cannot be read fails closed.
const memoryPins = new Map<string, EpochPin | null>();

// Each wallet is bound to the first userHash seen for it, with the highest epoch seen. Sign-out
// keeps this record (it clears the account-key record), so a signed-out device still refuses an
// older storage state. Keyed by the SHA-256 of the wallet address.
export type WalletPin = { userHash: string; pin: EpochPin | null };
const WALLET_PINS_KEY = 'walletPins';
let memoryWalletPins: Record<string, WalletPin> | null = null;

export const walletPinId = (walletAddress: string) => bytesToHex(sha256(utf8ToBytes(walletAddress.trim().toLowerCase())));

const validPin = (pin: unknown): pin is EpochPin | null =>
  pin === null ||
  (typeof (pin as EpochPin)?.accountKeyId === 'string' && /^[0-9a-f]{32}$/.test((pin as EpochPin).accountKeyId) &&
    ((pin as EpochPin).storageEpoch === 'committed' || (pin as EpochPin).storageEpoch === 'retired'));

async function readWalletPins(): Promise<Record<string, WalletPin>> {
  if (memoryWalletPins) return memoryWalletPins;
  const raw = await SecureStore.getItemAsync(WALLET_PINS_KEY, OPTIONS);
  const pins: Record<string, WalletPin> = {};
  if (raw) {
    const value = JSON.parse(raw) as { v?: unknown; pins?: Record<string, WalletPin> };
    if (value?.v !== 1 || !value.pins || typeof value.pins !== 'object') throw new Error('The stored chat storage state is unreadable.');
    for (const [id, entry] of Object.entries(value.pins)) {
      if (!/^[0-9a-f]{64}$/.test(id) || !/^[0-9a-f]{64}$/.test(entry?.userHash ?? '') || !validPin(entry?.pin ?? null)) {
        throw new Error('The stored chat storage state is unreadable.');
      }
      pins[id] = { userHash: entry.userHash, pin: entry.pin ?? null };
    }
  }
  memoryWalletPins = pins;
  return pins;
}

async function writeWalletPins(update: (pins: Record<string, WalletPin>) => void) {
  const pins = { ...(await readWalletPins()) };
  update(pins);
  memoryWalletPins = pins;
  await SecureStore.setItemAsync(WALLET_PINS_KEY, JSON.stringify({ v: 1, pins }), OPTIONS);
}

export async function loadWalletPin(walletAddress: string): Promise<WalletPin | null> {
  return (await readWalletPins())[walletPinId(walletAddress)] ?? null;
}

export async function bindWalletPin(walletAddress: string, value: WalletPin) {
  await writeWalletPins((pins) => {
    pins[walletPinId(walletAddress)] = { userHash: accountId(value.userHash), pin: value.pin };
  });
}

/** The wallet pins bound to this userHash, as [wallet id, pin] pairs. */
export async function walletPinsFor(userHash: string): Promise<[string, WalletPin][]> {
  const id = accountId(userHash);
  return Object.entries(await readWalletPins()).filter(([, value]) => value.userHash === id);
}

async function loadDevicePin(userHash: string) {
  const id = accountId(userHash);
  if (memoryPins.has(id)) return memoryPins.get(id) ?? null;
  const raw = await SecureStore.getItemAsync(pinKey(userHash), OPTIONS);
  let pin: EpochPin | null = null;
  if (raw) {
    const value = JSON.parse(raw) as { v?: unknown; accountKeyId?: unknown; storageEpoch?: unknown };
    if (value?.v !== 1 || typeof value.accountKeyId !== 'string' || !/^[0-9a-f]{32}$/.test(value.accountKeyId) ||
        (value.storageEpoch !== 'committed' && value.storageEpoch !== 'retired')) {
      throw new Error('The stored chat storage state is unreadable.');
    }
    pin = { accountKeyId: value.accountKeyId, storageEpoch: value.storageEpoch };
  }
  memoryPins.set(id, pin);
  return pin;
}

export const deviceKeyStore: Required<DeviceKeyStore> = {
  async load(userHash) {
    const raw = await SecureStore.getItemAsync(itemKey(userHash), OPTIONS);
    if (!raw) return null;
    const value = JSON.parse(raw) as { v?: unknown; key?: unknown; keyEpoch?: unknown; accountKeyId?: unknown };
    if (value?.v !== 1 || typeof value.key !== 'string' || !/^[0-9a-f]{64}$/.test(value.key) ||
        !Number.isSafeInteger(value.keyEpoch) || Number(value.keyEpoch) < 1 ||
        typeof value.accountKeyId !== 'string' || !/^[0-9a-f]{32}$/.test(value.accountKeyId)) {
      return null;
    }
    return { key: hexToBytes(value.key), keyEpoch: Number(value.keyEpoch), accountKeyId: value.accountKeyId };
  },
  async save(userHash, account) {
    const record = { v: 1, key: bytesToHex(account.key), keyEpoch: account.keyEpoch, accountKeyId: account.accountKeyId };
    await SecureStore.setItemAsync(itemKey(userHash), JSON.stringify(record), OPTIONS);
  },
  async clear(userHash) {
    await SecureStore.deleteItemAsync(itemKey(userHash), OPTIONS);
  },
  /** The higher of the device pin and the pins of the wallets bound to this userHash. */
  async loadPin(userHash) {
    const walletPin = (await walletPinsFor(userHash)).reduce<EpochPin | null>((pin, [, value]) => higherPin(pin, value.pin), null);
    return higherPin(await loadDevicePin(userHash), walletPin);
  },
  async savePin(userHash, pin) {
    memoryPins.set(accountId(userHash), pin);
    // Wallets bound to this userHash follow its epoch, a rollback's cleared pin included.
    await writeWalletPins((pins) => {
      for (const [id, value] of Object.entries(pins)) if (value.userHash === accountId(userHash)) pins[id] = { userHash: value.userHash, pin };
    });
    if (pin) {
      const record = { v: 1, accountKeyId: pin.accountKeyId, storageEpoch: pin.storageEpoch };
      await SecureStore.setItemAsync(pinKey(userHash), JSON.stringify(record), OPTIONS);
    } else {
      await SecureStore.deleteItemAsync(pinKey(userHash), OPTIONS);
    }
  },
};
