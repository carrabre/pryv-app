import { Image } from 'react-native';

const mockLibrary = jest.fn();
const mockDocuments = jest.fn();
const mockManipulate = jest.fn();
jest.mock('expo-image-picker', () => ({
  requestMediaLibraryPermissionsAsync: async () => ({ status: 'granted' }),
  launchImageLibraryAsync: () => mockLibrary(),
}));
jest.mock('expo-document-picker', () => ({ getDocumentAsync: () => mockDocuments() }));
jest.mock('expo-file-system', () => ({
  cacheDirectory: 'file:///cache/', EncodingType: { Base64: 'base64', UTF8: 'utf8' }, deleteAsync: async () => {}, readAsStringAsync: async () => 'AAAA',
}));
jest.mock('expo-modules-core', () => ({ requireOptionalNativeModule: () => ({ manipulate: () => {} }) }));
jest.mock('expo-image-manipulator', () => ({ manipulateAsync: (...args: unknown[]) => mockManipulate(...args), SaveFormat: { JPEG: 'jpeg' } }));

// eslint-disable-next-line import/first
import { pickFiles, pickImages } from '@/utils/attachments';

const picture = (width: number, height: number, bytes = 300) => ({ uri: 'file:///cache/ImagePicker/1.jpg', fileName: 'a.jpg', mimeType: 'image/jpeg', width, height, base64: 'A'.repeat(Math.ceil((bytes * 4) / 3)) });
const resizes = () => mockManipulate.mock.calls.map(([, actions]) => actions[0]?.resize?.width ?? null);
beforeEach(() => {
  jest.clearAllMocks();
  mockManipulate.mockResolvedValue({ uri: 'file:///cache/ImageManipulator/1.jpg', base64: 'AAAA' });
});

it('says so when more images are chosen than can be sent', async () => {
  mockLibrary.mockResolvedValue({ canceled: false, assets: Array.from({ length: 7 }, () => picture(100, 100)) });
  const { attachments, warnings } = await pickImages();
  expect(attachments).toHaveLength(5);
  expect(warnings).toEqual([expect.stringMatching(/first 5 of 7 images .*skipped/)]);
});

it('makes a picture smaller that has few bytes but more pixels than the enclave accepts', async () => {
  mockLibrary.mockResolvedValue({ canceled: false, assets: [picture(8064, 6048), picture(4032, 3024)] });
  await pickImages();
  expect(resizes()).toEqual([1920]); // only the 48-megapixel one
  // A document picker gives no size: it is read from the file.
  jest.spyOn(Image, 'getSize').mockImplementation(((_uri: string, done: (width: number, height: number) => void) => done(8064, 6048)) as never);
  mockDocuments.mockResolvedValue({ canceled: false, assets: [{ uri: 'file:///cache/DocumentPicker/1.jpg', name: 'b.jpg', mimeType: 'image/jpeg' }] });
  await pickFiles();
  expect(resizes()).toEqual([1920, 1920]);
});

it('never enlarges a long screenshot, and keeps it below the pixel limit', async () => {
  mockLibrary.mockResolvedValue({ canceled: false, assets: [picture(1290, 20_000, 2_000_000)] });
  await pickImages();
  expect(resizes()).toEqual([null]);
  mockManipulate.mockClear();
  mockLibrary.mockResolvedValue({ canceled: false, assets: [picture(1290, 60_000)] });
  await pickImages();
  const [width] = resizes();
  expect(width * width * (60_000 / 1290)).toBeLessThanOrEqual(40_000_000);
  expect(width).toBeGreaterThan(900);
});
