import * as FileSystem from 'expo-file-system';
import { VOICE_MODEL, VoiceModelRefusedError } from './voiceModel';
import type {
  SpeechToTextDownloadProgress,
  SpeechToTextEngine,
  SpeechToTextInitOptions,
  SpeechToTextTranscribeOptions,
} from './types';

type WhisperContext = {
  transcribe: (
    filePath: string,
    options?: { language?: string }
  ) => { promise: Promise<{ result?: string }>; stop: () => void };
  release?: () => Promise<void> | void;
};

const DIGEST_CHUNK_BYTES = 3 * 1024 * 1024;
const BINARY_DIGEST_CHUNK_BYTES = 1024 * 1024;
const bytesIn = (base64: string) => (base64.length / 4) * 3 - (base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0);
const yieldToEventLoop = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

type BinaryFileHandle = {
  readBytes: (length: number) => Uint8Array;
  close: () => void;
};

function openBinaryFile(uri: string): BinaryFileHandle | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const nextFs = require('expo-file-system/next') as {
      File?: new (uri: string) => { open?: () => BinaryFileHandle };
    };
    if (!nextFs?.File) return null;
    const handle = new nextFs.File(uri).open?.();
    if (!handle || typeof handle.readBytes !== 'function' || typeof handle.close !== 'function') {
      return null;
    }
    return handle;
  } catch {
    return null;
  }
}

async function hasDigest(uri: string, sha256: string): Promise<boolean> {
  const info = await FileSystem.getInfoAsync(uri);
  if (!info.exists) return false;
  // Loaded only when needed, as whisper.rn is.
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { default: QuickCrypto } = require('react-native-quick-crypto') as typeof import('react-native-quick-crypto');
  const hash = QuickCrypto.createHash('sha256');
  const size = info.size ?? 0;

  // Prefer binary reads + ArrayBuffer hashing: react-native-quick-crypto hashes an ArrayBuffer
  // directly in native code, avoiding multi-megabyte Base64 allocations and JS decoding stalls.
  const handle = openBinaryFile(uri);
  if (handle) {
    try {
      const hasNativeHash =
        typeof (hash as unknown as { internalHash?: unknown }).internalHash !== 'undefined';
      let position = 0;
      while (position < size) {
        const chunk = handle.readBytes(Math.min(BINARY_DIGEST_CHUNK_BYTES, size - position));
        if (!chunk || chunk.byteLength === 0) return false;
        if (hasNativeHash) {
          const exact =
            chunk.byteOffset === 0 && chunk.byteLength === chunk.buffer.byteLength
              ? chunk.buffer
              : chunk.buffer.slice(chunk.byteOffset, chunk.byteOffset + chunk.byteLength);
          hash.update(exact as ArrayBuffer);
        } else {
          hash.update(chunk as unknown as ArrayBuffer);
        }
        position += chunk.byteLength;
        await yieldToEventLoop();
      }
      return hash.digest('hex') === sha256;
    } finally {
      handle.close();
    }
  }

  for (let position = 0; position < size; ) {
    const length = Math.min(DIGEST_CHUNK_BYTES, size - position);
    const chunk = await FileSystem.readAsStringAsync(uri, { encoding: FileSystem.EncodingType.Base64, position, length });
    if (!chunk) return false;
    hash.update(chunk, 'base64');
    position += bytesIn(chunk); // a read may return less than it was asked for
    await yieldToEventLoop();
  }
  return hash.digest('hex') === sha256;
}

type WhisperModule = {
  initWhisper: (options: { filePath: string }) => Promise<WhisperContext>;
};

type ModelDownloadTask = {
  promise: Promise<string>;
  listeners: Set<(progress: SpeechToTextDownloadProgress) => void>;
  latestProgress: SpeechToTextDownloadProgress | null;
};

const modelDownloadTasks = new Map<string, ModelDownloadTask>();

export const createSpeechToTextEngine = (): SpeechToTextEngine => {
  let whisperContext: WhisperContext | null = null;
  let activeModelPath: string | null = null;
  let whisperModule: WhisperModule | null = null;

  const loadWhisperModule = async (): Promise<WhisperModule> => {
    if (whisperModule) {
      return whisperModule;
    }
    try {
      whisperModule = (await import('whisper.rn')) as WhisperModule;
      return whisperModule;
    } catch {
      throw new Error('Speech transcription dependency missing. Install `whisper.rn` and rebuild the app.');
    }
  };

  const resolveModelUrl = (baseUrl: string, modelFileName: string): string => {
    if (/\.bin([?#].*)?$/i.test(baseUrl)) {
      return baseUrl;
    }
    const normalizedBase = baseUrl.replace(/\/$/, '');
    return `${normalizedBase}/${modelFileName}`;
  };

  const createProgressPayload = (
    totalBytesWritten: number,
    totalBytesExpectedToWrite: number
  ): SpeechToTextDownloadProgress => {
    const progress =
      totalBytesExpectedToWrite > 0
        ? Math.min(1, totalBytesWritten / totalBytesExpectedToWrite)
        : null;
    return {
      totalBytesWritten,
      totalBytesExpectedToWrite,
      progress,
    };
  };

  const ensureModelFile = async (options: SpeechToTextInitOptions): Promise<string> => {
    const baseUrl = (options.baseUrl || VOICE_MODEL.baseUrl).trim();
    const modelFileName = options.modelFileName || VOICE_MODEL.fileName;
    const sha256 = options.modelSha256 || VOICE_MODEL.sha256;
    // Not in the document folder, which phone backups copy: the file can be downloaded again.
    const modelsDir = `${FileSystem.cacheDirectory}whisper/`;
    await FileSystem.makeDirectoryAsync(modelsDir, { intermediates: true });

    const modelPath = `${modelsDir}${modelFileName}`;
    const onModelDownloadProgress = options.onModelDownloadProgress;
    const subscribeToTask = (task: ModelDownloadTask) => {
      if (!onModelDownloadProgress) {
        return () => undefined;
      }
      task.listeners.add(onModelDownloadProgress);
      if (task.latestProgress) {
        onModelDownloadProgress(task.latestProgress);
      }
      return () => {
        task.listeners.delete(onModelDownloadProgress);
      };
    };

    const existing = modelDownloadTasks.get(modelPath);
    if (existing) {
      const unsubscribe = subscribeToTask(existing);
      try {
        return await existing.promise;
      } finally {
        unsubscribe();
      }
    }

    let task: ModelDownloadTask;
    const emitProgress = (totalBytesWritten: number, totalBytesExpectedToWrite: number) => {
      const payload = createProgressPayload(totalBytesWritten, totalBytesExpectedToWrite);
      task.latestProgress = payload;
      task.listeners.forEach((listener) => listener(payload));
    };

    const downloadPromise = (async (): Promise<string> => {
      // Only a file with the right digest gets this name.
      const modelInfo = await FileSystem.getInfoAsync(modelPath);
      const earlierDir = `${FileSystem.documentDirectory}whisper/`;
      if (!modelInfo.exists && (await hasDigest(`${earlierDir}${modelFileName}`, sha256))) {
        await FileSystem.moveAsync({ from: `${earlierDir}${modelFileName}`, to: modelPath });
      } else if (!modelInfo.exists) {
        const modelUrl = resolveModelUrl(baseUrl, modelFileName);
        // An interrupted download must never sit at modelPath, where it would count as complete.
        const partialPath = `${modelPath}.partial`;
        await FileSystem.deleteAsync(partialPath, { idempotent: true });
        const downloadResumable = FileSystem.createDownloadResumable(
          modelUrl,
          partialPath,
          {},
          ({ totalBytesWritten, totalBytesExpectedToWrite }) => {
            emitProgress(totalBytesWritten, totalBytesExpectedToWrite);
          }
        );
        const result = await downloadResumable.downloadAsync();
        if (result?.status !== 200) {
          await FileSystem.deleteAsync(partialPath, { idempotent: true });
          throw new Error('The voice model could not be downloaded. Try again.');
        }
        if (!(await hasDigest(partialPath, sha256))) {
          await FileSystem.deleteAsync(partialPath, { idempotent: true });
          throw new VoiceModelRefusedError();
        }
        await FileSystem.moveAsync({ from: partialPath, to: modelPath });
        const downloadedInfo = await FileSystem.getInfoAsync(modelPath);
        if (downloadedInfo.exists) {
          const size = downloadedInfo.size ?? 0;
          emitProgress(size, size);
        }
      }
      await FileSystem.deleteAsync(earlierDir, { idempotent: true });
      return modelPath;
    })();

    task = {
      promise: downloadPromise,
      listeners: new Set(),
      latestProgress: null,
    };
    const unsubscribe = subscribeToTask(task);
    modelDownloadTasks.set(modelPath, task);

    try {
      return await downloadPromise;
    } finally {
      unsubscribe();
      modelDownloadTasks.delete(modelPath);
    }
  };

  const init = async (options: SpeechToTextInitOptions) => {
    if (whisperContext) {
      return;
    }

    const { initWhisper } = await loadWhisperModule();
    let modelPath = await ensureModelFile(options);
    try {
      whisperContext = (await initWhisper({ filePath: modelPath })) as WhisperContext;
    } catch {
      // Earlier versions could keep a cut-off download here: replace the file once.
      await FileSystem.deleteAsync(modelPath, { idempotent: true });
      modelPath = await ensureModelFile(options);
      whisperContext = (await initWhisper({ filePath: modelPath })) as WhisperContext;
    }
    activeModelPath = modelPath;
  };

  const prefetchModel = async (options: SpeechToTextInitOptions) => {
    await ensureModelFile(options);
  };

  const transcribe = async (input: { uri?: string }, options: SpeechToTextTranscribeOptions) => {
    if (!whisperContext) {
      throw new Error('Whisper model is not initialized.');
    }
    if (!input.uri) {
      throw new Error('Missing audio file URI.');
    }

    const language = options.language && options.language !== 'auto' ? options.language : undefined;
    const { promise } = whisperContext.transcribe(input.uri, language ? { language } : undefined);
    const { result } = await promise;
    return { text: result?.trim() ?? '' };
  };

  const deleteModelData = async () => {
    const modelsDir = `${FileSystem.cacheDirectory}whisper/`;
    const dirInfo = await FileSystem.getInfoAsync(modelsDir);
    if (dirInfo.exists) {
      await FileSystem.deleteAsync(modelsDir, { idempotent: true });
    }
    activeModelPath = null;
    whisperContext = null;
  };

  const release = async () => {
    if (whisperContext?.release) {
      await whisperContext.release();
    }
    whisperContext = null;
    activeModelPath = null;
  };

  return {
    init,
    prefetchModel,
    transcribe,
    deleteModelData,
    release,
    isReady: () => Boolean(whisperContext && activeModelPath),
  };
};
