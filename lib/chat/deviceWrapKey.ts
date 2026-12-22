import { bytesToHex, hexToBytes, randomBytes } from '@noble/hashes/utils';
import { deleteSecret, loadSecret, saveSecret } from '@/lib/auth/secretStore';

// Until the user creates an account key, chats are wrapped by this random key. It exists only in this
// device's Keychain and survives sign-out, because nothing else could decrypt those chats.
export class ChatKeyOnOtherDeviceError extends Error {
  constructor() {
    super('Your chats were encrypted on another device. There, open Account, create an account key and save its recovery key. Then enter the recovery key here.');
    this.name = 'ChatKeyOnOtherDeviceError';
  }
}

function secretName(userHash: string) {
  const id = userHash.trim().toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(id)) throw new Error('Invalid account identifier.');
  return `chatKey.${id}`;
}

export const hasDeviceWrapKey = async (userHash: string) => (await loadSecret(secretName(userHash))) !== null;

/** Only once the account and its chats are deleted: nothing else could decrypt them. */
export const forgetDeviceWrapKey = async (userHash: string) => deleteSecret(secretName(userHash));

export async function loadDeviceWrapKey(userHash: string, hasStoredChats: () => Promise<boolean>): Promise<Uint8Array> {
  const name = secretName(userHash);
  const stored = await loadSecret(name);
  if (stored) {
    if (!/^[0-9a-f]{64}$/.test(stored)) throw new Error('The chat key stored on this device is unreadable.');
    return hexToBytes(stored);
  }
  if (await hasStoredChats()) throw new ChatKeyOnOtherDeviceError();
  const key = randomBytes(32);
  await saveSecret(name, bytesToHex(key));
  return key;
}
