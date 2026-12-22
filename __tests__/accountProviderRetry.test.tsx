import React from 'react';
import renderer, { act } from 'react-test-renderer';

const mockAccount = { address: `0x${'ab'.repeat(20)}`, signMessage: async ({ message }: { message: string }) => `signed(${message})` };
jest.mock('@/lib/auth/useClerkAccount', () => ({ useClerkAccount: () => ({ account: mockAccount, hasFinishedLoading: true }) }));
jest.mock('@/lib/auth/clerkAccount', () => ({ signOutAccount: async () => {} }));
jest.mock('@/constants/api', () => ({ TEE_ENCLAVE_URL: 'https://tee.example', buildTeeEnclaveUrl: (path: string) => `https://tee.example${path}` }));
jest.mock('@/utils/pendingPromptRequests', () => ({ clearPendingPromptRequestsForUser: async () => {} }));
jest.mock('@/lib/chat/deviceKeyStore', () => ({ deviceKeyStore: { clear: async () => {} } }));
jest.mock('@/lib/chat/accountKeysClient', () => ({ invalidateChatKeyring: () => {} }));
jest.mock('expo-file-system', () => ({ cacheDirectory: null }));
jest.mock('@react-native-async-storage/async-storage', () => {
  const items = new Map<string, string>();
  return {
    __esModule: true,
    default: {
      getItem: async (key: string) => items.get(key) ?? null,
      setItem: async (key: string, value: string) => void items.set(key, value),
      removeItem: async (key: string) => void items.delete(key),
      multiSet: async (entries: [string, string][]) => entries.forEach(([key, value]) => items.set(key, value)),
      multiRemove: async (keys: string[]) => keys.forEach((key) => items.delete(key)),
      getAllKeys: async () => [...items.keys()],
    },
  };
});

// eslint-disable-next-line import/first
import { AccountProvider, useAccount } from '@/providers/AccountProvider';

afterEach(() => jest.useRealTimers());

it('signs again when it repeats a request, because the server accepts a signature once', async () => {
  jest.useFakeTimers();
  // The enclave's rule: each message counts once, also when storage then fails.
  const seen = new Set<string>();
  const answers: string[] = [];
  const failures = new Map([['/user-hash', 1], ['/user', 2]]);
  global.fetch = jest.fn(async (input: string, init: { headers: Record<string, string> }) => {
    const { pathname } = new URL(input);
    const message = init.headers['x-pryv-tee-auth-message'] ?? JSON.stringify(init.headers);
    const left = failures.get(pathname) ?? 0;
    const status = seen.has(message) ? 403 : left > 0 ? 503 : 200;
    seen.add(message);
    failures.set(pathname, left - 1);
    answers.push(`${pathname} ${status}`);
    const body = pathname === '/user-hash' ? { userHash: 'a'.repeat(64) } : { user: { id: 'a'.repeat(64), tier: 'free' } };
    return { ok: status === 200, status, text: async () => JSON.stringify(status === 200 ? body : { code: status === 403 ? 'NONCE_REPLAY' : 'STORAGE_UNAVAILABLE' }) };
  }) as unknown as typeof fetch;

  let latest!: ReturnType<typeof useAccount>;
  const Probe = () => {
    latest = useAccount();
    return null;
  };
  await act(async () => { renderer.create(<AccountProvider><Probe /></AccountProvider>); });
  for (let i = 0; i < 10; i += 1) await act(async () => { await jest.advanceTimersByTimeAsync(1000); });

  expect(answers).toEqual(['/user-hash 503', '/user-hash 200', '/user 503', '/user 503', '/user 200']);
  expect(latest.user).toMatchObject({ tier: 'free' });
  expect(latest.error).toBeNull();
});
