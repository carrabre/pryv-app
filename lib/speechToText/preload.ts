import { Platform } from 'react-native';
import { createSpeechToTextEngine } from './index';
import type { SpeechToTextEngine, SpeechToTextInitOptions } from './types';

const DEFAULT_WEB_MODEL_ID = 'Xenova/whisper-base';
const DEFAULT_NATIVE_MODEL_ID = 'ggml-base';
const DEFAULT_NATIVE_MODEL_FILE = 'ggml-base.bin';
const DEFAULT_NATIVE_MODEL_BASE_URL = 'https://huggingface.co/ggerganov/whisper.cpp/resolve/main';

const normalizeUrl = (value?: string): string | undefined => {
  const trimmed = value?.trim();
  if (!trimmed) {
    return undefined;
  }
  return trimmed.replace(/\/$/, '');
};

const createInitOptions = (): SpeechToTextInitOptions => {
  const isWeb = Platform.OS === 'web';
  const webModelId = process.env.EXPO_PUBLIC_ASR_WEB_MODEL_ID?.trim() || DEFAULT_WEB_MODEL_ID;
  const webModelBaseUrl = normalizeUrl(process.env.EXPO_PUBLIC_ASR_WEB_MODEL_BASE_URL);
  const nativeModelBaseUrl =
    normalizeUrl(process.env.EXPO_PUBLIC_ASR_MODEL_BASE_URL) || DEFAULT_NATIVE_MODEL_BASE_URL;

  return {
    modelId: isWeb ? webModelId : DEFAULT_NATIVE_MODEL_ID,
    baseUrl: isWeb ? webModelBaseUrl : nativeModelBaseUrl,
    wasmPath: isWeb && webModelBaseUrl ? `${webModelBaseUrl}/wasm/` : undefined,
    modelFileName: isWeb ? undefined : DEFAULT_NATIVE_MODEL_FILE,
    allowRemoteModels: isWeb ? !webModelBaseUrl : undefined,
  };
};

let preloadEngine: SpeechToTextEngine | null = null;
let preloadPromise: Promise<void> | null = null;
let preloadCompleted = false;

export const isSpeechToTextModelPreloaded = (): boolean => preloadCompleted;

export const takePreloadedSpeechToTextEngine = (): SpeechToTextEngine | null => {
  if (!preloadEngine || !preloadCompleted || !preloadEngine.isReady()) {
    return null;
  }

  const engine = preloadEngine;
  preloadEngine = null;
  preloadCompleted = false;
  return engine;
};

export const preloadSpeechToTextModel = async (): Promise<void> => {
  if (preloadCompleted) {
    return;
  }
  if (preloadPromise) {
    return preloadPromise;
  }

  if (!preloadEngine) {
    preloadEngine = createSpeechToTextEngine();
  }
  const options = createInitOptions();

  const pendingPreload = (async () => {
    await preloadEngine?.init(options);
    preloadCompleted = true;
  })()
    .catch(async (error) => {
      preloadCompleted = false;
      await preloadEngine?.release();
      preloadEngine = null;
      throw error;
    })
    .finally(() => {
      preloadPromise = null;
    });

  preloadPromise = pendingPreload;
  return pendingPreload;
};
