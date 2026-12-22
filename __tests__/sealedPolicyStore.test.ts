import type { PolicyStore } from '@/lib/sealed/policy';

const mockSecure = {
  value: null as string | null,
  failRead: false,
  failWrite: false,
  writes: [] as string[],
};

jest.mock('expo-secure-store', () => ({
  AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY: 0,
  getItem: () => {
    if (mockSecure.failRead) throw new Error('keychain unavailable');
    return mockSecure.value;
  },
  setItem: (_key: string, value: string) => {
    if (mockSecure.failWrite) throw new Error('keychain unavailable');
    mockSecure.writes.push(value);
    mockSecure.value = value;
  },
}));

const policy = (sequence: number, digit = 'a') => ({ sequence, sha256: digit.repeat(64) });

// A fresh module per test: the store keeps the highest policy of the process in memory.
function freshStore(): PolicyStore {
  let store: PolicyStore | undefined;
  jest.isolateModules(() => {
    store = require('@/lib/sealedTransport/policyStore.native').sealedPolicyStore;
  });
  return store!;
}

describe('native sealed policy store', () => {
  beforeEach(() => {
    Object.assign(mockSecure, { value: null, failRead: false, failWrite: false, writes: [] });
  });

  it('round-trips the accepted policy', () => {
    const store = freshStore();
    expect(store.load()).toBeNull();
    store.save(policy(5));
    expect(freshStore().load()).toEqual(policy(5));
  });

  it('fails closed when the record cannot be read or parsed', () => {
    mockSecure.failRead = true;
    expect(() => freshStore().load()).toThrow('policy store');
    mockSecure.failRead = false;
    for (const corrupt of ['{not json', '{"sequence":"7","sha256":"' + 'a'.repeat(64) + '"}', '{"sequence":7,"sha256":"short"}', 'null']) {
      mockSecure.value = corrupt;
      expect(() => freshStore().load()).toThrow('policy store');
      expect(() => freshStore().save(policy(9))).toThrow('policy store');
    }
    expect(mockSecure.writes).toEqual([]);
  });

  it('never writes a lower sequence than the stored or in-memory one', () => {
    mockSecure.value = JSON.stringify(policy(10));
    const store = freshStore();
    store.save(policy(4, 'b'));
    expect(mockSecure.writes).toEqual([]);
    expect(store.load()).toEqual(policy(10));

    // The keychain lost the record: the in-memory sequence still bounds rollback.
    store.save(policy(12, 'c'));
    mockSecure.value = null;
    store.save(policy(11, 'd'));
    expect(mockSecure.writes).toEqual([JSON.stringify(policy(12, 'c'))]);
    expect(store.load()).toEqual(policy(12, 'c'));
  });

  it('stops verification when the new policy cannot be stored', () => {
    const store = freshStore();
    mockSecure.failWrite = true;
    expect(() => store.save(policy(3))).toThrow('policy store');
  });
});
