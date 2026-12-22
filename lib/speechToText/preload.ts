import { createSpeechToTextEngine } from './index';
import type { SpeechToTextEngine, SpeechToTextInitOptions } from './types';
import { VOICE_MODEL } from './voiceModel';

const normalizeUrl = (value?: string): string | undefined => {
  const trimmed = value?.trim();
  if (!trimmed) {
    return undefined;
  }
  return trimmed.replace(/\/$/, '');
};

const createInitOptions = (): SpeechToTextInitOptions => {
  const nativeModelBaseUrl =
    normalizeUrl(process.env.EXPO_PUBLIC_ASR_MODEL_BASE_URL) || VOICE_MODEL.baseUrl;

  return {
    modelId: VOICE_MODEL.id,
    baseUrl: nativeModelBaseUrl,
    modelFileName: VOICE_MODEL.fileName,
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
  })().catch(async (error) => {
    preloadCompleted = false;
    await preloadEngine?.release();
    preloadEngine = null;
    throw error;
  }).finally(() => {
    preloadPromise = null;
  });
  preloadPromise = pendingPreload;

  return pendingPreload;
};
