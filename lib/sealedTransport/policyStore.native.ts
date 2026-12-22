import * as SecureStore from 'expo-secure-store';
import { SealedError } from '@/lib/sealed/bytes';
import type { AcceptedPolicy, PolicyStore } from '@/lib/sealed/policy';

// The accepted release policy {sequence, sha256} bounds rollback (docs/SEALED_INFERENCE.md,
// "Release policy and revocation"). selectPolicy() reads it synchronously.
const KEY = 'sealed.policy';
const OPTIONS = {
  keychainService: 'pryv.sealed.v1',
  keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
};

// The highest policy accepted in this process.
let sessionPolicy: AcceptedPolicy | null = null;

const higher = (a: AcceptedPolicy | null, b: AcceptedPolicy | null) => (!a || (b && b.sequence > a.sequence) ? b : a);

// Fails closed: a record that cannot be read or parsed stops verification instead of letting an
// older policy through.
function stored(): AcceptedPolicy | null {
  let raw: string | null;
  try {
    raw = SecureStore.getItem(KEY, OPTIONS);
  } catch {
    throw new SealedError('policy store');
  }
  if (raw === null) return null;
  try {
    const value = JSON.parse(raw) as { sequence?: unknown; sha256?: unknown };
    if (Number.isSafeInteger(value?.sequence) && Number(value.sequence) >= 0 &&
        typeof value.sha256 === 'string' && /^[0-9a-f]{64}$/.test(value.sha256)) {
      return { sequence: Number(value.sequence), sha256: value.sha256 };
    }
  } catch {}
  throw new SealedError('policy store');
}

export const sealedPolicyStore: PolicyStore = {
  load() {
    return higher(stored(), sessionPolicy);
  },
  // Never lowers the persisted sequence. A failed write stops verification.
  save(accepted) {
    const current = higher(stored(), sessionPolicy);
    if (current && current.sequence > accepted.sequence) return;
    sessionPolicy = accepted;
    try {
      SecureStore.setItem(KEY, JSON.stringify(accepted), OPTIONS);
    } catch {
      throw new SealedError('policy store');
    }
  },
};
