import * as SecureStore from 'expo-secure-store';
import type { RollbackTokenRecord, RollbackTokenStore } from './accountKeys';

// The token of a rollback this device started (docs/ACCOUNT_KEYS.md section 11), in memory and in
// SecureStore with its creation time, so a crash can resume it. It is deleted when the rollback
// completes, when a commit ends it and when the user cancels, and is never used more than 24 hours
// after its reopen.
const OPTIONS = {
  keychainService: 'pryv.account-keys.v1',
  keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
};
const memory = new Map<string, RollbackTokenRecord | null>();

function itemKey(userHash: string) {
  if (!/^[0-9a-f]{64}$/i.test(userHash)) throw new Error('Invalid account identifier.');
  return `rollbackToken.${userHash.toLowerCase()}`;
}

function parse(raw: string | null): RollbackTokenRecord | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as Partial<RollbackTokenRecord> & { v?: unknown };
    if (value?.v === 1 && typeof value.token === 'string' && /^[0-9a-f]{64}$/.test(value.token) &&
        typeof value.tokenHash === 'string' && /^[0-9a-f]{64}$/.test(value.tokenHash) &&
        typeof value.accountKeyId === 'string' && /^[0-9a-f]{32}$/.test(value.accountKeyId) &&
        Number.isSafeInteger(value.createdAt)) {
      return { token: value.token, tokenHash: value.tokenHash, accountKeyId: value.accountKeyId, createdAt: Number(value.createdAt) };
    }
  } catch {}
  // An unreadable record cannot resume anything: the next rollback starts with a fresh token.
  return null;
}

export const rollbackTokens: RollbackTokenStore = {
  async load(userHash) {
    const key = itemKey(userHash);
    if (memory.has(key)) return memory.get(key) ?? null;
    const record = parse(await SecureStore.getItemAsync(key, OPTIONS));
    memory.set(key, record);
    return record;
  },
  async save(userHash, record) {
    const key = itemKey(userHash);
    memory.set(key, record);
    try {
      if (record) await SecureStore.setItemAsync(key, JSON.stringify({ v: 1, ...record }), OPTIONS);
      else await SecureStore.deleteItemAsync(key, OPTIONS);
    } catch {
      // The keychain is unavailable: the token lives in memory for this session only.
    }
  },
};
