import { SealedError } from '@/lib/sealed/bytes';
import type { AcceptedPolicy, PolicyStore } from '@/lib/sealed/policy';

// Web has no SecureStore: keep the accepted policy in localStorage, else in page memory.
const KEY = 'pryv.sealed.policy';
let sessionPolicy: AcceptedPolicy | null = null;

const higher = (a: AcceptedPolicy | null, b: AcceptedPolicy | null) => (!a || (b && b.sequence > a.sequence) ? b : a);

// A stored record that cannot be parsed fails closed. Without localStorage, page memory applies.
function stored(): AcceptedPolicy | null {
  let raw: string | null | undefined;
  try {
    raw = globalThis.localStorage?.getItem(KEY);
  } catch {
    return null;
  }
  if (!raw) return null;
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
  save(accepted) {
    const current = higher(stored(), sessionPolicy);
    if (current && current.sequence > accepted.sequence) return;
    sessionPolicy = accepted;
    try {
      globalThis.localStorage?.setItem(KEY, JSON.stringify(accepted));
    } catch {}
  },
};
