import { createHash } from 'crypto';
import * as FileSystem from 'expo-file-system';
import React from 'react';
import renderer, { act } from 'react-test-renderer';
import { useSpeechToTextPreload } from '@/hooks/useSpeechToTextPreload';
import { createSpeechToTextEngine } from '@/lib/speechToText/index.native';
import { VoiceModelRefusedError } from '@/lib/speechToText/voiceModel';

const mockPreload = jest.fn();
jest.mock('@/lib/speechToText/preload', () => ({ isSpeechToTextModelPreloaded: () => false, preloadSpeechToTextModel: () => mockPreload() }));

const mockFiles = new Map<string, string>();
let mockDownload: (to: string) => Promise<{ status: number }>;
let mockBinaryOpen: ((uri: string) => { readBytes: (length: number) => Uint8Array; close: () => void }) | null = null;
jest.mock('react-native-quick-crypto', () => ({ __esModule: true, default: { createHash: jest.requireActual('crypto').createHash } }));
jest.mock('expo-file-system/next', () => ({
  File: function File(uri: string) {
    return {
      open: () => {
        if (!mockBinaryOpen) throw new Error('binary fs disabled');
        return mockBinaryOpen(uri);
      },
    };
  },
}));
jest.mock('expo-file-system', () => ({
  documentDirectory: 'file:///docs/',
  cacheDirectory: 'file:///cache/',
  EncodingType: { Base64: 'base64' },
  readAsStringAsync: async (path: string, { position, length }: { position: number; length: number }) =>
    // Android may return less than it was asked for.
    Buffer.from(mockFiles.get(path) ?? '').subarray(position, position + Math.min(length, 1_000_000)).toString('base64'),
  getInfoAsync: async (path: string) => ({ exists: mockFiles.has(path), size: mockFiles.get(path)?.length ?? 0 }),
  makeDirectoryAsync: async () => {},
  deleteAsync: async (path: string) => {
    for (const name of [...mockFiles.keys()]) if (name.startsWith(path)) mockFiles.delete(name);
  },
  moveAsync: async ({ from, to }: { from: string; to: string }) => {
    mockFiles.set(to, mockFiles.get(from) ?? '');
    mockFiles.delete(from);
  },
  createDownloadResumable: (_url: string, to: string) => ({ downloadAsync: () => mockDownload(to) }),
}));

const WHOLE = 'whole model '.repeat(400_000); // more than one chunk
const modelSha256 = createHash('sha256').update(WHOLE).digest('hex');
const options = { modelId: 'm', baseUrl: 'https://models.example', modelFileName: 'm.bin', modelSha256 } as Parameters<
  ReturnType<typeof createSpeechToTextEngine>['init']
>[0];
const complete = async (to: string) => {
  mockFiles.set(to, WHOLE);
  return { status: 200 };
};
const model = () => [...mockFiles.keys()].filter((path) => path.endsWith('.bin'));

beforeEach(() => {
  mockFiles.clear();
  mockBinaryOpen = null;
});

it('never keeps an interrupted or failed download as the model', async () => {
  mockDownload = async (to) => {
    mockFiles.set(to, 'whole');
    throw new Error('connection lost');
  };
  await expect(createSpeechToTextEngine().prefetchModel!(options)).rejects.toThrow('connection lost');
  expect(model()).toEqual([]);
  mockDownload = async (to) => {
    mockFiles.set(to, 'Not found');
    return { status: 404 };
  };
  await expect(createSpeechToTextEngine().prefetchModel!(options)).rejects.toThrow('could not be downloaded');
  expect(model()).toEqual([]);

  mockDownload = complete;
  await createSpeechToTextEngine().prefetchModel!(options);
  expect(model().map((path) => mockFiles.get(path))).toEqual([WHOLE]);
});

it('refuses and deletes any other file, whoever serves it', async () => {
  mockDownload = async (to) => {
    mockFiles.set(to, `${WHOLE}changed`);
    return { status: 200 };
  };
  await expect(createSpeechToTextEngine().prefetchModel!(options)).rejects.toThrow('not the expected file');
  expect([...mockFiles.keys()]).toEqual([]);
});

it('moves the file of an earlier version out of the backup, if it is the right one', async () => {
  const download = jest.fn(complete);
  mockDownload = download;
  mockFiles.set('file:///docs/whisper/m.bin', WHOLE);
  await createSpeechToTextEngine().prefetchModel!(options);
  expect([...mockFiles.keys()]).toEqual(['file:///cache/whisper/m.bin']);
  expect(download).not.toHaveBeenCalled();

  mockFiles.clear();
  mockFiles.set('file:///docs/whisper/m.bin', 'something else');
  await createSpeechToTextEngine().prefetchModel!(options);
  expect([...mockFiles.keys()]).toEqual(['file:///cache/whisper/m.bin']);
  expect(download).toHaveBeenCalledTimes(1);
});

it('downloads a refused file once, not every 30 seconds', async () => {
  jest.useFakeTimers();
  const Preload = () => {
    useSpeechToTextPreload(true);
    return null;
  };
  for (const [error, downloads] of [[new Error('connection lost'), 5], [new VoiceModelRefusedError(), 1]] as const) {
    mockPreload.mockReset().mockRejectedValue(error);
    let tree!: renderer.ReactTestRenderer;
    await act(async () => { tree = renderer.create(React.createElement(Preload)); });
    await act(async () => { await jest.advanceTimersByTimeAsync(121_000); });
    expect(mockPreload).toHaveBeenCalledTimes(downloads);
    act(() => tree.unmount());
  }
  jest.useRealTimers();
});

it('hashes the downloaded model from binary chunks when expo-file-system/next is available', async () => {
  const raw = Buffer.from(WHOLE, 'utf8');
  const readAsStringSpy = jest.spyOn(FileSystem, 'readAsStringAsync');
  const close = jest.fn();
  let offset = 0;
  const readBytes = jest.fn((length: number) => {
    const slice = raw.subarray(offset, offset + length);
    offset += slice.byteLength;
    return Uint8Array.from(slice);
  });
  mockBinaryOpen = () => ({ readBytes, close });

  try {
    mockDownload = complete;
    await createSpeechToTextEngine().prefetchModel!(options);
    expect(readBytes).toHaveBeenCalled();
    expect(close).toHaveBeenCalledTimes(1);
    expect(readAsStringSpy).not.toHaveBeenCalled();
    expect(model().map((path) => mockFiles.get(path))).toEqual([WHOLE]);
  } finally {
    mockBinaryOpen = null;
    readAsStringSpy.mockRestore();
  }
});
