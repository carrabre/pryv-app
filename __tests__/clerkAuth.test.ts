const mockSecrets = new Map<string, string>();
jest.mock('@/lib/auth/secretStore', () => ({
  loadSecret: async (name: string) => mockSecrets.get(name) ?? null,
  saveSecret: async (name: string, value: string) => void mockSecrets.set(name, value),
  deleteSecret: async (name: string) => void mockSecrets.delete(name),
}));

const mockUser = {
  id: 'user_2abc',
  unsafeMetadata: {} as Record<string, unknown>,
  reload: jest.fn(async () => {}),
  delete: jest.fn(async () => {}),
  update: jest.fn(async ({ unsafeMetadata }: { unsafeMetadata: Record<string, unknown> }) => {
    mockUser.unsafeMetadata = unsafeMetadata;
  }),
};
const mockGetToken = jest.fn(async (_options?: { skipCache?: boolean }): Promise<string | null> => 'aaa.bbb.ccc');
const mockClerk: { user: typeof mockUser | null; session: { getToken: typeof mockGetToken } } = { user: mockUser, session: { getToken: mockGetToken } };
const mockSignOut = jest.fn(async () => {});
jest.mock('@/lib/auth/clerk', () => ({
  get clerk() { return mockClerk; },
  clerkPublishableKey: 'pk_test_dGVzdC5jbGVyay5hY2NvdW50cy5kZXYk',
  signOutOfClerk: () => mockSignOut(),
}));

import { accountForUser, deleteSignInRecord, signOutAccount } from '@/lib/auth/clerkAccount';
import { clerkAccountAddress, issuerFromPublishableKey } from '@/lib/auth/clerkConfig';
import { loadDeviceSigner, signerFromPrivateKey } from '@/lib/auth/deviceSigner';
import { loadDeviceWrapKey } from '@/lib/chat/deviceWrapKey';

beforeEach(() => {
  mockClerk.user = mockUser;
  mockUser.unsafeMetadata = {};
  jest.clearAllMocks();
});

describe('Clerk account', () => {
  it('derives the identifier the enclave derives (pryv-tee tests/test_clerk_auth.py)', () => {
    const issuer = issuerFromPublishableKey('pk_test_dGVzdC5jbGVyay5hY2NvdW50cy5kZXYk');
    expect(issuer).toBe('https://test.clerk.accounts.dev');
    expect(clerkAccountAddress(issuer, 'user_2abc')).toBe('0xfdfba4df3f205b694772536c8cdcf85a9c86c034');
    expect(() => issuerFromPublishableKey('sk_test_abc')).toThrow('not a Clerk publishable key');
  });

  it('signs EIP-191 messages exactly as eth_account does', () => {
    const signer = signerFromPrivateKey(new Uint8Array(32).fill(0x11));
    expect(signer.address).toBe('0x19e7e376e7c213b7e7e7e46cc70a5dd086daff2a');
    expect(signer.sign('Pryv ✓')).toBe('0x633ccb4cc51a4109a2a9d96c2c926c7c98232e410285d869e3bd61f33e2eaf36686225c2d47d5255cd00ffb8478fa79b59940520239a99bed8db8e864adfbf811c');
  });

  it('enrolls the device once, refreshes the token, then signs with both proofs', async () => {
    mockUser.unsafeMetadata = { theme: 'dark', pryv_devices: ['0xother'] };
    const { address, sign } = await loadDeviceSigner();
    const account = accountForUser('user_2abc');
    const [first] = await Promise.all([account.signMessage({ message: 'hello' }), account.signMessage({ message: 'again' })]);
    expect(first).toBe(`${sign('hello')}.aaa.bbb.ccc`);
    expect(mockUser.update).toHaveBeenCalledTimes(1);
    expect(mockUser.unsafeMetadata).toEqual({ theme: 'dark', pryv_devices: ['0xother', address] });
    expect(mockGetToken).toHaveBeenCalledWith({ skipCache: true });
  });

  it('enrolls again after ten other sign-ins pushed the device out of the list', async () => {
    const { address } = await loadDeviceSigner();
    // Clerk: the token names what the server holds. This client's copy of the user goes stale.
    let server: string[] = [address];
    const token = (devices: unknown) => `aaa.${Buffer.from(JSON.stringify({ sub: 'user_2abc', pryv_dk: devices })).toString('base64url')}.ccc`;
    mockUser.unsafeMetadata = { pryv_devices: server };
    mockUser.reload.mockImplementation(async () => { mockUser.unsafeMetadata = { pryv_devices: server }; });
    mockUser.update.mockImplementation(async ({ unsafeMetadata }) => {
      mockUser.unsafeMetadata = unsafeMetadata;
      server = unsafeMetadata.pryv_devices as string[];
    });
    mockGetToken.mockImplementation(async () => token(server));
    const account = accountForUser('user_2abc');
    const listed = async () => JSON.parse(Buffer.from((await account.signMessage({ message: 'm' })).split('.')[2], 'base64url').toString()).pryv_dk;
    expect(await listed()).toContain(address);
    expect(mockUser.reload).not.toHaveBeenCalled();
    server = Array.from({ length: 10 }, (_, index) => `0x${String(index).padStart(40, '0')}`);
    expect(await listed()).toContain(address);
    expect(server).toHaveLength(10);
    expect(mockUser.update).toHaveBeenCalledTimes(1);

    // A token without the list, from a Clerk instance that is not set up, cannot be repaired here.
    mockGetToken.mockImplementation(async () => token(undefined));
    await account.signMessage({ message: 'm' });
    expect(mockUser.update).toHaveBeenCalledTimes(1);
    mockUser.reload.mockImplementation(async () => {});
    mockUser.update.mockImplementation(async ({ unsafeMetadata }) => { mockUser.unsafeMetadata = unsafeMetadata; });
    mockGetToken.mockImplementation(async () => 'aaa.bbb.ccc');
  });

  it('refuses to sign for a user who is no longer signed in', async () => {
    const account = accountForUser('user_2abc');
    mockClerk.user = null;
    await expect(account.signMessage({ message: 'hello' })).rejects.toThrow('Sign in again');
    mockClerk.user = mockUser;
    await expect(accountForUser('user_other').signMessage({ message: 'hello' })).rejects.toThrow('Sign in again');
  });

  it('deletes the sign-in record, and does nothing when signed out', async () => {
    await deleteSignInRecord();
    mockClerk.user = null;
    await deleteSignInRecord();
    expect(mockUser.delete).toHaveBeenCalledTimes(1);
  });

  it('withdraws and deletes the device key on sign-out', async () => {
    const { address } = await loadDeviceSigner();
    mockUser.unsafeMetadata = { pryv_devices: ['0xother', address] };
    await signOutAccount();
    expect(mockUser.unsafeMetadata).toEqual({ pryv_devices: ['0xother'] });
    expect(mockSignOut).toHaveBeenCalled();
    expect((await loadDeviceSigner()).address).not.toBe(address);
  });

  it('signs out also when the stored device key cannot be read', async () => {
    await signOutAccount(); // forgets the key that is loaded
    mockSignOut.mockClear();
    mockSecrets.set('deviceSigner', 'not a key');
    await expect(loadDeviceSigner()).rejects.toThrow();
    await signOutAccount();
    expect(mockSignOut).toHaveBeenCalledTimes(1);
    expect(mockSecrets.has('deviceSigner')).toBe(false);
  });
});

describe('device chat key', () => {
  const userHash = 'a'.repeat(64);
  it('is random, stored once, and never replaced when chats already exist elsewhere', async () => {
    await expect(loadDeviceWrapKey(userHash, async () => true)).rejects.toThrow('another device');
    const key = await loadDeviceWrapKey(userHash, async () => false);
    expect(key).toHaveLength(32);
    expect(await loadDeviceWrapKey(userHash, async () => true)).toEqual(key);
    expect(await loadDeviceWrapKey('b'.repeat(64), async () => false)).not.toEqual(key);
  });
});
