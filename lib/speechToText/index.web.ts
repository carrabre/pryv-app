import type { SpeechToTextEngine } from './types';

const unsupported = async (): Promise<never> => {
  throw new Error(
    'Web speech-to-text is not included in the public build. Add and review a browser adapter before enabling microphone transcription on web.'
  );
};

export const createSpeechToTextEngine = (): SpeechToTextEngine => ({
  init: unsupported,
  prefetchModel: unsupported,
  transcribe: unsupported,
  deleteModelData: async () => {},
  release: async () => {},
  isReady: () => false,
});
