export type SpeechToTextTask = 'transcribe' | 'translate';

export type SpeechToTextDownloadProgress = {
  totalBytesWritten: number;
  totalBytesExpectedToWrite: number;
  progress: number | null;
};

export type SpeechToTextInitOptions = {
  modelId: string;
  baseUrl?: string;
  wasmPath?: string;
  modelFileName?: string;
  /** Refuse any other file. The app's own model if left out. */
  modelSha256?: string;
  allowRemoteModels?: boolean;
  onModelDownloadProgress?: (progress: SpeechToTextDownloadProgress) => void;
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
