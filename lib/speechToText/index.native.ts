import * as FileSystem from 'expo-file-system';
import { initWhisper } from 'whisper.rn';
import type { SpeechToTextEngine, SpeechToTextInitOptions, SpeechToTextTranscribeOptions } from './types';

type WhisperContext = {
  transcribe: (
    filePath: string,
    options?: { language?: string }
  ) => { promise: Promise<{ result?: string }>; stop: () => void };
  release?: () => Promise<void> | void;
};

const DEFAULT_MODEL_FILE = 'ggml-base.bin';

export const createSpeechToTextEngine = (): SpeechToTextEngine => {
  let whisperContext: WhisperContext | null = null;
  let activeModelPath: string | null = null;

  const ensureModelFile = async (options: SpeechToTextInitOptions): Promise<string> => {
    const baseUrl = options.baseUrl;
    if (!baseUrl) {
      throw new Error('Missing model base URL. Set EXPO_PUBLIC_ASR_MODEL_BASE_URL.');
    }

    const modelFileName = options.modelFileName || DEFAULT_MODEL_FILE;
    const modelsDir = `${FileSystem.documentDirectory}whisper/`;
    await FileSystem.makeDirectoryAsync(modelsDir, { intermediates: true });

    const modelPath = `${modelsDir}${modelFileName}`;
    const modelInfo = await FileSystem.getInfoAsync(modelPath);
    if (!modelInfo.exists) {
      const normalizedBase = baseUrl.replace(/\/$/, '');
      const modelUrl = `${normalizedBase}/${modelFileName}`;
      await FileSystem.downloadAsync(modelUrl, modelPath);
    }

    return modelPath;
  };

  const init = async (options: SpeechToTextInitOptions) => {
    if (whisperContext) {
      return;
    }

    const modelPath = await ensureModelFile(options);
    activeModelPath = modelPath;
    whisperContext = (await initWhisper({ filePath: modelPath })) as WhisperContext;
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
    transcribe,
    deleteModelData,
    release,
    isReady: () => Boolean(whisperContext && activeModelPath),
  };
};
