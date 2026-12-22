import Toast from 'react-native-toast-message';
import { buildTeeEnclaveUrl } from '@/constants/api';
import { buildAuthMessage, buildWalletAuthHeaders } from '@/utils/api';
import {
  AccountKeyLockedError,
  bindAuthMessageToBody,
  chatKeyringFor,
  checkStorageState,
  createStorageTransport,
  freshRollbackToken,
  ownRollbackToken,
  StorageApiError,
  StorageRegressedError,
  unlockAccountKey,
  type AccountKeysState,
  type EpochPin,
  type StorageRequest,
  type StorageTransportOptions,
} from './accountKeys';
import { bindWalletPin, deviceKeyStore, loadWalletPin, walletPinId, walletPinsFor } from './deviceKeyStore';
import { forgetDeviceWrapKey, hasDeviceWrapKey, loadDeviceWrapKey } from './deviceWrapKey';
import { rollbackTokens } from './rollbackTokens';
import {
  clearUserWrapKeyCache,
  getUserWrapKey,
  recallAccountKey,
  rememberAccountKey,
  type AccountKeyMaterial,
  type ChatKeyring,
} from './encryptedV2';

// Port of pryv-chat-ui lib/chat/account-keys-client.ts for the native app.
export type AccountKeyIdentity = {
  walletAddress: string;
  userHash: string;
  signMessage: (message: string) => Promise<string>;
  // The development self-test targets a local TEE with its own fetch.
  baseUrl?: string;
  fetchImpl?: typeof fetch;
};

const STATE_TTL_MS = 30_000;
const stateCache = new Map<string, { state: AccountKeysState; at: number }>();

// Each request signs a fresh wallet auth message for its action. The body-bound actions sent here
// (account_keys_write, storage_epoch_*, chat_write and chat_history_write) also sign the SHA-256 of
// the exact body bytes, which are sent as signed (docs/ACCOUNT_KEYS.md section 9).
export function storageRequestFor(identity: AccountKeyIdentity): StorageRequest {
  return async (method, path, { action, query, body, bindBody }) => {
    const base = identity.baseUrl ? `${identity.baseUrl.replace(/\/+$/, '')}${path}` : buildTeeEnclaveUrl(path);
    if (!base) throw new Error('TEE enclave URL not configured');
    const url = new URL(base);
    for (const [name, value] of Object.entries(query ?? {})) url.searchParams.set(name, value);
    const text = body ? JSON.stringify(body) : undefined;
    const authMessage = bindBody && text !== undefined ? bindAuthMessageToBody(buildAuthMessage(action), text) : buildAuthMessage(action);
    const signature = await identity.signMessage(authMessage);
    const res = await (identity.fetchImpl ?? fetch)(url.toString(), {
      method,
      headers: {
        Accept: 'application/json',
        ...(text !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...(buildWalletAuthHeaders(identity.walletAddress, authMessage, signature) as Record<string, string>),
      },
      ...(text !== undefined ? { body: text } : {}),
    });
    const responseText = await res.text();
    let parsed: unknown = null;
    try {
      parsed = responseText ? JSON.parse(responseText) : null;
    } catch {}
    // A 429 says how long to wait in its body (retryAfter) and its Retry-After header.
    const retryAfter = res.status === 429 ? Number(res.headers?.get?.('Retry-After')) : NaN;
    return { status: res.status, body: parsed, ...(Number.isFinite(retryAfter) ? { retryAfter } : {}) };
  };
}

export function accountKeyTransport(identity: AccountKeyIdentity, options: StorageTransportOptions = {}) {
  return createStorageTransport(identity.userHash, storageRequestFor(identity), options);
}

export function walletWrapKeyFor(identity: AccountKeyIdentity) {
  return () =>
    getUserWrapKey({
      walletAddress: identity.walletAddress,
      userHash: identity.userHash,
      loadKey: () => loadDeviceWrapKey(identity.userHash, async () => (await accountKeyTransport(identity).getHistory()) !== null),
    });
}

export function invalidateChatKeyring(userHash?: string | null) {
  if (userHash) stateCache.delete(userHash);
  else stateCache.clear();
}

/**
 * What the user must know before signing out of this phone, or null when it holds no key that is
 * needed. A store that cannot be read counts as a key.
 */
export async function signOutWarning(userHash: string, hasChats: boolean): Promise<string | null> {
  if (await deviceKeyStore.load(userHash).catch(() => true)) {
    return 'This phone holds the account key that opens your chats, and signing out deletes it. To open your chats again you need your recovery key. If you no longer have it, stay signed in and create a new one under Account key.';
  }
  // Once an account key exists, chats no longer depend on the device key.
  const hasAccountKey = await deviceKeyStore.loadPin(userHash).then((pin) => pin !== null, () => false);
  if (!hasChats || hasAccountKey || !(await hasDeviceWrapKey(userHash).catch(() => true))) return null;
  return 'Your chats open only on this phone. Its key stays here when you sign out, but losing the phone or deleting the app loses your chats. To keep them, stay signed in, choose "Move chats to an account key" under Account and save the recovery key.';
}

/**
 * The server deleted the account. The same sign-in may start a new one, so this phone keeps nothing
 * that belongs to the old one: its account key, epoch pin, rollback token and device key.
 */
export async function forgetDeletedAccount(userHash: string) {
  clearUserWrapKeyCache();
  invalidateChatKeyring(userHash);
  await Promise.allSettled([
    deviceKeyStore.savePin(userHash, null),
    deviceKeyStore.clear(userHash),
    rollbackTokens.save(userHash, null),
    forgetDeviceWrapKey(userHash),
  ]);
}

// A 426 after the save already retried with a fresh storage epoch: usually this device has not
// unlocked the account key yet.
export const STORAGE_UPGRADED_MESSAGE =
  'Chat storage was upgraded to an account key. Unlock it with your recovery key under Account to keep saving chats.';

export class AccountIdentityChangedError extends Error {
  constructor() {
    super('The server reported a different chat account for this wallet than this device has seen. Nothing was saved. Contact support if this persists.');
    this.name = 'AccountIdentityChangedError';
  }
}

const stateLoads = new Map<string, Promise<AccountKeysState>>();

// Saves, history loads and chat opens all load the storage state first, one load at a time per
// wallet. They wait out at most one short rate limit, with a notice, and otherwise fail at once
// with the wait shown, so a 429 never holds that queue. Only the migration runner waits as long as
// the server asks.
const INTERACTIVE_RATE_LIMIT_WAIT_MS = 10_000;

function notifyRateLimited(seconds: number) {
  Toast.show({ type: 'info', text1: 'Chat storage is busy', text2: `Retrying in ${seconds} s.` });
}

// A rollback this device started keeps its pin until the rollback completes, so storage reports a
// lower state meanwhile. This process accepts that only while its rollback runner runs, or once the
// user confirmed resuming the rollback in this session (docs/ACCOUNT_KEYS.md section 11).
const activeRollbacks = new Map<string, number>();
const confirmedRollbacks = new Set<string>();

/** Runs this device's rollback; while it runs, chat saves accept the reopened state. */
export async function runOwnRollback<T>(userHash: string, resumeConfirmed: boolean, run: () => Promise<T>) {
  const id = userHash.toLowerCase();
  if (resumeConfirmed) confirmedRollbacks.add(id);
  activeRollbacks.set(id, (activeRollbacks.get(id) ?? 0) + 1);
  invalidateChatKeyring(userHash);
  try {
    return await run();
  } finally {
    const left = (activeRollbacks.get(id) ?? 1) - 1;
    if (left > 0) activeRollbacks.set(id, left);
    else activeRollbacks.delete(id);
    invalidateChatKeyring(userHash);
  }
}

/** A rollback this device started is not finished: nothing is saved until the user resumes it. */
export class RollbackPendingError extends StorageRegressedError {
  readonly startedAt: number;
  readonly state: AccountKeysState;
  constructor(startedAt: number, state: AccountKeysState) {
    super();
    this.message = 'A rollback this device started is not finished, so nothing was saved. Resume it in the account key settings under Account.';
    this.name = 'RollbackPendingError';
    this.startedAt = startedAt;
    this.state = state;
  }
}

/**
 * Never falls back to legacy: a storage error is an error, and a regression is refused. Loads for
 * one wallet run one at a time, so a first sight cannot race the pin it saves.
 */
export function loadAccountKeysState(identity: AccountKeyIdentity, fresh = false): Promise<AccountKeysState> {
  const lane = walletPinId(identity.walletAddress);
  const run = (stateLoads.get(lane) ?? Promise.resolve())
    .catch(() => null)
    .then(() => loadStateNow(identity, fresh));
  stateLoads.set(lane, run);
  run
    .finally(() => {
      if (stateLoads.get(lane) === run) stateLoads.delete(lane);
    })
    .catch(() => {});
  return run;
}

async function loadStateNow(identity: AccountKeyIdentity, fresh: boolean) {
  // The userHash derives from the account address with a deployment-constant salt, so it never
  // changes for an account: a different one is refused, never followed.
  const userHash = identity.userHash.toLowerCase();
  const walletPin = await loadWalletPin(identity.walletAddress);
  if (walletPin && walletPin.userHash !== userHash) throw new AccountIdentityChangedError();
  // A userHash bound to another wallet (a shared device that switched wallets) is refused too.
  const walletId = walletPinId(identity.walletAddress);
  if ((await walletPinsFor(userHash)).some(([id]) => id !== walletId)) throw new AccountIdentityChangedError();
  const cached = stateCache.get(identity.userHash);
  // Migrating is short-lived and its write format can change at any time, so it is always re-read.
  const reusable = cached && cached.state.storageEpoch !== 'migrating';
  if (!fresh && reusable && Date.now() - cached.at < STATE_TTL_MS) return cached.state;
  const state = await accountKeyTransport(identity, { maxRateLimitWaitMs: INTERACTIVE_RATE_LIMIT_WAIT_MS, onRateLimited: notifyRateLimited })
    .getState()
    .catch((error) => {
      if (!(error instanceof StorageApiError) || error.status !== 429) throw error;
      const seconds = Math.max(Math.ceil(Number(error.details.retryAfter)) || 1, 1);
      throw new StorageApiError(`Chat storage is busy. Try again in ${seconds} s.`, 429, error.code, error.details);
    });
  // The higher of the device pin and the wallet pin: after sign-out only the wallet pin is left.
  const pin = await deviceKeyStore.loadPin(identity.userHash);
  const token = await rollbackTokens.load(identity.userHash);
  const { manifest, storageEpoch } = state;
  // A commit for the token's key ends any rollback: the token can never be used again.
  if (token && token.accountKeyId === manifest?.accountKeyId && (storageEpoch === 'committed' || storageEpoch === 'retired')) {
    await rollbackTokens.save(identity.userHash, null);
  }
  // This device's own rollback, still under its committed pin: reopened (migrating, with its
  // token's hash) or completed with the final response lost (legacy). Never accepted silently.
  const ownRollback =
    pin?.storageEpoch === 'committed' &&
    ((storageEpoch === 'migrating' && pin.accountKeyId === manifest?.accountKeyId && ownRollbackToken(token, manifest)) ||
      (storageEpoch === 'legacy' && !manifest && freshRollbackToken(token, pin.accountKeyId)));
  let next: EpochPin | null;
  if (!ownRollback) {
    next = checkStorageState(state, pin);
  } else if (storageEpoch === 'migrating' && (activeRollbacks.has(userHash) || confirmedRollbacks.has(userHash))) {
    next = pin;
  } else {
    throw new RollbackPendingError(ownRollback.createdAt, state);
  }
  if (next && (next.storageEpoch !== pin?.storageEpoch || next.accountKeyId !== pin?.accountKeyId)) {
    await deviceKeyStore.savePin(identity.userHash, next);
  }
  // The first sight binds the wallet; later epochs follow through savePin.
  if (!walletPin) await bindWalletPin(identity.walletAddress, { userHash, pin: next });
  stateCache.set(identity.userHash, { state, at: Date.now() });
  return state;
}

/** Keys for reading both formats and writing the format the storage epoch requires. */
export async function getChatKeyring(identity: AccountKeyIdentity): Promise<ChatKeyring> {
  const state = await loadAccountKeysState(identity);
  const { manifest, storageEpoch } = state;
  let account: AccountKeyMaterial | null = null;
  if (manifest) {
    account = recallAccountKey(identity.userHash, manifest.accountKeyId, manifest.keyEpoch);
    if (!account) {
      // The recovery key is entered in the account-key panel; until then this device is locked.
      account = await unlockAccountKey({ userHash: identity.userHash, manifest, deviceStore: deviceKeyStore }).catch((error) => {
        if (error instanceof AccountKeyLockedError && storageEpoch === 'migrating') return null;
        throw error;
      });
      if (account) rememberAccountKey(identity.userHash, account);
    }
  }
  const needsWallet = storageEpoch === 'legacy' || storageEpoch === 'migrating';
  return chatKeyringFor(
    identity.userHash,
    storageEpoch,
    needsWallet ? await walletWrapKeyFor(identity)() : null,
    account,
    Boolean(manifest?.rollbackPending)
  );
}
