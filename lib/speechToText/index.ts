import type { SpeechToTextEngine } from './types';

export const createSpeechToTextEngine = (): SpeechToTextEngine => {
  throw new Error('Speech-to-text engine is not available in this environment.');
};

export * from './types';
