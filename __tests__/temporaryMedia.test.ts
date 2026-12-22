const mockDelete = jest.fn(async (_uri: string, _options?: unknown) => {});
jest.mock('expo-file-system', () => ({ cacheDirectory: 'file:///app/cache/', deleteAsync: (uri: string, options?: unknown) => mockDelete(uri, options) }));

import { clearTemporaryMedia, deleteTemporaryMedia } from '@/utils/temporaryMedia';

const deleted = () => mockDelete.mock.calls.map(([uri]) => uri);
beforeEach(() => mockDelete.mockClear());

it('deletes copies in the app cache and nothing else', async () => {
  await deleteTemporaryMedia([
    { uri: 'file:///app/cache/DocumentPicker/1/scan.pdf' },
    { uri: 'file:///storage/Documents/original.pdf' },
    { uri: 'content://media/external/1' },
    { uri: null },
    {},
  ]);
  expect(deleted()).toEqual(['file:///app/cache/DocumentPicker/1/scan.pdf']);
});

it('clears what earlier sessions left, and never fails', async () => {
  mockDelete.mockRejectedValueOnce(new Error('busy'));
  await clearTemporaryMedia();
  expect(deleted()).toEqual(['DocumentPicker', 'ImagePicker', 'ImageManipulator', 'AV', 'Audio'].map((folder) => `file:///app/cache/${folder}`));
});
