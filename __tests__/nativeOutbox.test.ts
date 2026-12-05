import { readSnapshot, writeSnapshot, forgetSnapshot } from '@/lib/outbox/snapshot.native';
import { clearPendingPromptRequestsForUser, loadPendingPromptRequests, patchPendingPromptRequest, upsertPendingPromptRequest } from '@/utils/pendingPromptRequests';

const mockKeys = new Map<string, string>();
const mockFiles = new Map<string, string>();
const mockOrdinary = new Map<string, string>();
let mockFail = '';
jest.mock('expo-secure-store', () => ({
  AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY: 3,
  getItemAsync: async (k: string) => mockKeys.get(k) ?? null,
  setItemAsync: async (k: string, v: string) => {
    if (mockFail === 'commit' && JSON.parse(v).slot !== null) throw new Error('locked');
    mockKeys.set(k, v);
  },
  deleteItemAsync: async (k: string) => { mockKeys.delete(k); },
}));
jest.mock('expo-file-system', () => ({
  cacheDirectory: 'file:///private-cache/',
  getInfoAsync: async (k: string) => ({ exists: mockFiles.has(k) }),
  readAsStringAsync: async (k: string) => mockFiles.get(k),
  writeAsStringAsync: async (k: string, v: string) => {
    mockFiles.set(k, mockFail === 'write' ? v.slice(0, -12) : v);
  },
  deleteAsync: async (k: string) => { mockFiles.delete(k); },
}));
jest.mock('@react-native-async-storage/async-storage', () => ({
  __esModule: true,
  default: {
    getItem: async (k: string) => mockOrdinary.get(k) ?? null,
    setItem: async (k: string, value: string) => { mockOrdinary.set(k, value); },
    removeItem: async (k: string) => { mockOrdinary.delete(k); },
  },
}));
jest.mock('@/lib/outbox/snapshot', () => jest.requireActual('@/lib/outbox/snapshot.native'));

const entry = (userId: string, requestId: string) => ({
  userId, requestId, chatId: 'chat', startedAt: Date.now(), updatedAt: Date.now(), status: 'accepted' as const,
  title: 'PRIVATE TITLE', resultEncryptionKey: 'PRIVATE RESULT KEY',
});
beforeEach(() => { mockKeys.clear(); mockFiles.clear(); mockOrdinary.clear(); mockFail = ''; });

it.each(['write', 'commit'])('resumes migration after an interrupted %s', async (failure) => {
  const old = entry('owner', 'request');
  mockOrdinary.set('pending_prompt_requests:v1', JSON.stringify([old]));
  mockFail = failure;
  await expect(loadPendingPromptRequests('owner')).rejects.toThrow();
  expect(mockOrdinary.size).toBe(1);
  mockFail = '';
  expect(await loadPendingPromptRequests('owner')).toEqual([expect.objectContaining(old)]);
  expect(mockOrdinary.size).toBe(0);
  const backup = JSON.stringify([...mockFiles]);
  for (const marker of ['owner', old.title, old.requestId, old.resultEncryptionKey]) expect(backup).not.toContain(marker);
  expect(await loadPendingPromptRequests('another')).toEqual([]);
});

it('serializes concurrent changes and keeps identical request IDs distinct across accounts', async () => {
  await Promise.all([upsertPendingPromptRequest(entry('a', 'one')), upsertPendingPromptRequest(entry('b', 'one')),
    upsertPendingPromptRequest(entry('a', 'two'))]);
  await patchPendingPromptRequest('a', 'one', { userId: 'b', chatId: 'wrong', status: 'streaming' });
  expect(await loadPendingPromptRequests('a')).toHaveLength(2);
  expect((await loadPendingPromptRequests('b'))[0].status).toBe('accepted');
  const a = (await loadPendingPromptRequests('a')).find((r) => r.requestId === 'one');
  expect(a).toMatchObject({ userId: 'a', chatId: 'chat', status: 'streaming' });
  await forgetSnapshot('a');
  expect(await readSnapshot('a')).toBeNull();
  expect(await readSnapshot('b')).not.toBeNull();
});

it('preserves the last commit on failed updates and rejects rollback to a previous slot generation', async () => {
  await writeSnapshot('a', 'one');
  const [oldPath, oldValue] = [...mockFiles][0];
  mockFail = 'commit';
  await expect(writeSnapshot('a', 'two')).rejects.toThrow();
  expect(await readSnapshot('a')).toBe('one');
  mockFail = '';
  await writeSnapshot('a', 'two');
  await writeSnapshot('a', 'three');
  mockFiles.set(oldPath, oldValue);
  await expect(readSnapshot('a')).rejects.toThrow();
});

it('can sign out one account before migration without deleting another account’s legacy request', async () => {
  const other = entry('b', 'request');
  const key = 'pending_prompt_requests:v1';
  mockOrdinary.set(key, JSON.stringify([entry('a', 'request'), other]));
  await writeSnapshot('a', 'private retry');
  await clearPendingPromptRequestsForUser('a');
  expect(await readSnapshot('a')).toBeNull();
  expect(JSON.parse(mockOrdinary.get(key)!)).toEqual([other]);
});
