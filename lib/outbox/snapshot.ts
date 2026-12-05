// Web has no device-bound native keystore. Retry data lives only in this page session.
const snapshots = new Map<string, string>();

export async function readSnapshot(account: string): Promise<string | null> {
  return snapshots.get(account) ?? null;
}

export async function writeSnapshot(account: string, plaintext: string): Promise<void> {
  snapshots.set(account, plaintext);
}

export async function forgetSnapshot(account: string): Promise<void> {
  snapshots.delete(account);
}
