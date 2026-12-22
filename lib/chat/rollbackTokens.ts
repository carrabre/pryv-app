import type { RollbackTokenRecord, RollbackTokenStore } from './accountKeys';

// Web has no device-bound native keystore: the rollback token lives in page memory only
// (see rollbackTokens.native.ts).
const memory = new Map<string, RollbackTokenRecord>();

export const rollbackTokens: RollbackTokenStore = {
  async load(userHash) {
    return memory.get(userHash) ?? null;
  },
  async save(userHash, record) {
    if (record) memory.set(userHash, record);
    else memory.delete(userHash);
  },
};
