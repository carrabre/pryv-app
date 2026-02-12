import * as FileSystem from 'expo-file-system';
import type { SpeechToTextEngine, SpeechToTextInitOptions, SpeechToTextTranscribeOptions } from './types';

type WhisperContext = {
  transcribe: (
    filePath: string,
    options?: { language?: string }
  ) => { promise: Promise<{ result?: string }>; stop: () => void };
  release?: () => Promise<void> | void;
};

const DEFAULT_MODEL_FILE = 'ggml-base.bin';
const DEFAULT_MODEL_BASE_URL = 'https://huggingface.co/ggerganov/whisper.cpp/resolve/main';

type WhisperModule = {
  initWhisper: (options: { filePath: string }) => Promise<WhisperContext>;
};

const modelDownloadPromises = new Map<string, Promise<string>>();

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

  const ensureModelFile = async (options: SpeechToTextInitOptions): Promise<string> => {
    const baseUrl = (options.baseUrl || DEFAULT_MODEL_BASE_URL).trim();
    const modelFileName = options.modelFileName || DEFAULT_MODEL_FILE;
    const modelsDir = `${FileSystem.documentDirectory}whisper/`;
    await FileSystem.makeDirectoryAsync(modelsDir, { intermediates: true });

    const modelPath = `${modelsDir}${modelFileName}`;
    const existing = modelDownloadPromises.get(modelPath);
    if (existing) {
      return existing;
    }
    const downloadPromise = (async () => {
      const modelInfo = await FileSystem.getInfoAsync(modelPath);
      if (!modelInfo.exists) {
        const modelUrl = resolveModelUrl(baseUrl, modelFileName);
        await FileSystem.downloadAsync(modelUrl, modelPath);
      }
      return modelPath;
    })();
    modelDownloadPromises.set(modelPath, downloadPromise);
    try {
      return await downloadPromise;
    } finally {
      modelDownloadPromises.delete(modelPath);
    }
  };

  const init = async (options: SpeechToTextInitOptions) => {
    if (whisperContext) {
      return;
    }

    const modelPath = await ensureModelFile(options);
    activeModelPath = modelPath;
    const { initWhisper } = await loadWhisperModule();
    whisperContext = (await initWhisper({ filePath: modelPath })) as WhisperContext;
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
    const modelsDir = `${FileSystem.documentDirectory}whisper/`;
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
