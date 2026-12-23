const mockGetDocumentAsync = jest.fn();
const mockReadAsStringAsync = jest.fn();
const mockGetInfoAsync = jest.fn();

jest.mock('expo-document-picker', () => ({
  getDocumentAsync: (...args: unknown[]) => mockGetDocumentAsync(...args),
}));

jest.mock('expo-file-system', () => ({
  readAsStringAsync: (...args: unknown[]) => mockReadAsStringAsync(...args),
  getInfoAsync: (...args: unknown[]) => mockGetInfoAsync(...args),
  EncodingType: {
    UTF8: 'utf8',
    Base64: 'base64',
  },
}));

jest.mock('expo-image-picker', () => ({
  requestMediaLibraryPermissionsAsync: jest.fn(),
  launchImageLibraryAsync: jest.fn(),
  requestCameraPermissionsAsync: jest.fn(),
  launchCameraAsync: jest.fn(),
}));

jest.mock('expo-modules-core', () => ({
  requireOptionalNativeModule: jest.fn(() => null),
}));

import { pickFiles, readCsvAttachment } from '@/utils/attachments';

describe('attachment csv handling', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('reads csv attachments with parsed metadata', async () => {
    mockReadAsStringAsync.mockResolvedValue('name,email\nAda,ada@example.com');
    mockGetInfoAsync.mockResolvedValue({ exists: true, size: 128 });

    await expect(
      readCsvAttachment({
        uri: 'file:///contacts.csv',
        fileName: 'contacts.csv',
        mimeType: 'text/csv',
        reportedSize: 128,
      })
    ).resolves.toEqual({
      name: 'contacts.csv',
      type: 'csv',
      uri: 'file:///contacts.csv',
      text: 'name,email\nAda,ada@example.com',
      rowCount: 2,
      columnCount: 2,
      delimiter: ',',
      mimeType: 'text/csv',
      size: 128,
    });
  });

  it('accepts csv files in the generic picker flow', async () => {
    mockGetDocumentAsync.mockResolvedValue({
      canceled: false,
      assets: [
        {
          uri: 'file:///contacts.csv',
          mimeType: 'text/csv',
          name: 'contacts.csv',
          size: 256,
        },
      ],
    });
    mockReadAsStringAsync.mockResolvedValue('name,email\nAda,ada@example.com');
    mockGetInfoAsync.mockResolvedValue({ exists: true, size: 256 });

    const result = await pickFiles();

    expect(mockGetDocumentAsync).toHaveBeenCalledWith(
      expect.objectContaining({
        type: expect.arrayContaining(['text/csv']),
      })
    );
    expect(result.attachments).toHaveLength(1);
    expect(result.attachments[0]).toMatchObject({
      type: 'csv',
      name: 'contacts.csv',
      rowCount: 2,
      columnCount: 2,
      delimiter: ',',
    });
  });

  it('requests Android CSV MIME types and normalizes them to text/csv', async () => {
    mockGetDocumentAsync.mockResolvedValue({
      canceled: false,
      assets: [
        {
          uri: 'file:///table.csv',
          mimeType: 'text/comma-separated-values',
          name: 'table.csv',
          size: 72,
        },
      ],
    });
    mockReadAsStringAsync.mockResolvedValue('name,phone\nAda,555-0100');
    mockGetInfoAsync.mockResolvedValue({ exists: true, size: 72 });

    const result = await pickFiles();

    expect(mockGetDocumentAsync).toHaveBeenCalledWith(
      expect.objectContaining({
        type: expect.arrayContaining(['text/csv', 'text/comma-separated-values', 'application/csv']),
      })
    );
    expect(result.attachments).toHaveLength(1);
    expect(result.attachments[0]).toMatchObject({
      type: 'csv',
      mimeType: 'text/csv',
      name: 'table.csv',
    });
  });
});
