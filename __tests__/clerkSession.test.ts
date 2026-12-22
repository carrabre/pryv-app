const mockSecrets = new Map([['clerkClient', 'token']]);
jest.mock('@/lib/auth/secretStore', () => ({
  loadSecret: async (name: string) => mockSecrets.get(name) ?? null,
  saveSecret: async (name: string, value: string) => void mockSecrets.set(name, value),
  deleteSecret: async (name: string) => void mockSecrets.delete(name),
}));
const mockLoad = jest.fn(async (_options: unknown) => {});
const mockSignOut = jest.fn(async () => {});
jest.mock('@clerk/clerk-js/headless', () => ({
  Clerk: class {
    load = mockLoad;
    signOut = mockSignOut;
    __unstable__onBeforeRequest() {}
    __unstable__onAfterResponse() {}
  },
}));
process.env.EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY = 'pk_test_dGVzdC5jbGVyay5hY2NvdW50cy5kZXYk';
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { loadClerk, onSignOut, signOutOfClerk } = require('@/lib/auth/clerk') as typeof import('@/lib/auth/clerk');

it('asks Clerk to report an unreachable network, and can load again after one', async () => {
  mockLoad.mockRejectedValueOnce(new Error('offline'));
  await expect(loadClerk()).rejects.toThrow('offline');
  await loadClerk();
  expect(mockLoad).toHaveBeenCalledTimes(2);
  expect(mockLoad).toHaveBeenLastCalledWith(expect.objectContaining({ experimental: { rethrowOfflineNetworkErrors: true } }));
});

it('signs out on this device even when Clerk fails', async () => {
  mockSignOut.mockRejectedValueOnce(new Error('Internal error'));
  const signedOut = jest.fn();
  const stop = onSignOut(signedOut);
  await signOutOfClerk();
  stop();
  expect(mockSecrets.has('clerkClient')).toBe(false);
  expect(signedOut).toHaveBeenCalledTimes(1);
});
