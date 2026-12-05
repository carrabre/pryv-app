import { Buffer } from 'buffer';
import { xchacha20poly1305 } from '@noble/ciphers/chacha';
import { sha256 } from '@noble/hashes/sha2';
import { bytesToHex, hexToBytes, randomBytes, utf8ToBytes } from '@noble/hashes/utils';
import * as FileSystem from 'expo-file-system';
import * as SecureStore from 'expo-secure-store';

type Pointer = { key: string; handle: string; slot: 0 | 1 | null; nonce: string | null };
const options = {
  keychainService: 'pryv.retry.v2',
  keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
};

const accountKey = (account: string) => 'retry.' + bytesToHex(sha256(utf8ToBytes(account)));
const pathFor = (handle: string, slot: number) => {
  if (!FileSystem.cacheDirectory) throw new Error('Private retry storage is unavailable.');
  return FileSystem.cacheDirectory + 'pryv-retry-' + handle + '-' + slot;
};

async function readPointer(account: string): Promise<Pointer | null> {
  const raw = await SecureStore.getItemAsync(accountKey(account), options);
  if (raw === null) return null;
  const p = JSON.parse(raw);
  if (!p || !/^[a-f0-9]{64}$/.test(p.key) || !/^[a-f0-9]{32}$/.test(p.handle) ||
      (p.slot !== 0 && p.slot !== 1 && p.slot !== null) ||
      (p.slot !== null && !/^[0-9a-f]{48}$/.test(p.nonce))) {
    throw new Error('Invalid retry storage key.');
  }
  return p;
}

function cipherFor(account: string, p: Pointer, slot: number, nonce: Uint8Array) {
  const context = JSON.stringify(['pryv/retry', 2, account, p.handle, slot]);
  return xchacha20poly1305(hexToBytes(p.key), nonce, utf8ToBytes(context));
}

async function openSlot(account: string, p: Pointer, slot: number, expectedNonce: string | null): Promise<string> {
  const raw = await FileSystem.readAsStringAsync(pathFor(p.handle, slot));
  const bytes = Buffer.from(raw, 'base64');
  const nonce = bytes.subarray(0, 24);
  if (bytesToHex(nonce) !== expectedNonce) throw new Error('Stale retry snapshot.');
  const plaintext = cipherFor(account, p, slot, nonce).decrypt(bytes.subarray(24));
  return Buffer.from(plaintext).toString('utf8');
}

export async function readSnapshot(account: string): Promise<string | null> {
  const p = await readPointer(account);
  if (!p || p.slot === null) return null;
  // The OS can evict retry files under storage pressure or during reinstall.
  if (!(await FileSystem.getInfoAsync(pathFor(p.handle, p.slot))).exists) return null;
  return openSlot(account, p, p.slot, p.nonce);
}

export async function writeSnapshot(account: string, plaintext: string): Promise<void> {
  let p = await readPointer(account);
  if (!p) {
    p = { key: bytesToHex(randomBytes(32)), handle: bytesToHex(randomBytes(16)), slot: null, nonce: null };
    await SecureStore.setItemAsync(accountKey(account), JSON.stringify(p), options);
  }
  const slot = p.slot === 0 ? 1 : 0;
  const nonce = randomBytes(24);
  const ciphertext = cipherFor(account, p, slot, nonce).encrypt(utf8ToBytes(plaintext));
  await FileSystem.writeAsStringAsync(pathFor(p.handle, slot), Buffer.concat([nonce, ciphertext]).toString('base64'));
  if ((await openSlot(account, p, slot, bytesToHex(nonce))) !== plaintext) throw new Error('Retry write verification failed.');
  // Only publish a fully written, authenticated slot. A retry overwrites an interrupted staging slot.
  await SecureStore.setItemAsync(accountKey(account), JSON.stringify({ ...p, slot, nonce: bytesToHex(nonce) }), options);
  if (p.slot !== null) {
    await FileSystem.deleteAsync(pathFor(p.handle, p.slot), { idempotent: true }).catch(() => {});
  }
}

export async function forgetSnapshot(account: string): Promise<void> {
  let pointer: Pointer | null;
  try {
    pointer = await readPointer(account);
  } finally {
    await SecureStore.deleteItemAsync(accountKey(account), options);
  }
  if (!pointer) return;
  for (const slot of [0, 1]) {
    await FileSystem.deleteAsync(pathFor(pointer.handle, slot), { idempotent: true }).catch(() => {});
  }
}
