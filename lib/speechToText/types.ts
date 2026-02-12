export type SpeechToTextTask = 'transcribe' | 'translate';

export type SpeechToTextInitOptions = {
  modelId: string;
  baseUrl?: string;
  wasmPath?: string;
  modelFileName?: string;
  allowRemoteModels?: boolean;
};

export type SpeechToTextTranscribeOptions = {
  language: string;
  task?: SpeechToTextTask;
};

export type SpeechToTextResult = {
  text: string;
  language?: string;
};

export type SpeechToTextInput = {
  uri?: string;
  blob?: Blob;
};

export type SpeechToTextEngine = {
  init: (options: SpeechToTextInitOptions) => Promise<void>;
  prefetchModel?: (options: SpeechToTextInitOptions) => Promise<void>;
  transcribe: (input: SpeechToTextInput, options: SpeechToTextTranscribeOptions) => Promise<SpeechToTextResult>;
  deleteModelData: () => Promise<void>;
  release: () => Promise<void>;
  isReady: () => boolean;
};
