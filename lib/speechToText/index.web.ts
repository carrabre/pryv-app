import type { SpeechToTextEngine, SpeechToTextInitOptions, SpeechToTextTranscribeOptions } from './types';

type WhisperPipeline = (audio: { array: Float32Array; sampling_rate: number }, options?: { language?: string }) => Promise<{ text: string }>;
type PipelineProgressEvent = {
  loaded?: number;
  total?: number;
  progress?: number;
};
type TransformersModule = {
  env: {
    allowRemoteModels: boolean;
    localModelPath?: string;
    useBrowserCache: boolean;
    backends: {
      onnx: {
        wasm: {
          wasmPaths?: string;
        };
      };
    };
  };
  pipeline: (
    task: 'automatic-speech-recognition',
    modelId: string,
    options?: { dtype?: string; progress_callback?: (event: PipelineProgressEvent) => void }
  ) => Promise<WhisperPipeline>;
};

const decodeAudioBlob = async (blob: Blob): Promise<{ array: Float32Array; samplingRate: number }> => {
  const arrayBuffer = await blob.arrayBuffer();
  const audioContext = new (window.AudioContext || (window as any).webkitAudioContext)();
  const audioBuffer = await audioContext.decodeAudioData(arrayBuffer);
  const targetRate = 16000;
  if (audioBuffer.sampleRate === targetRate) {
    return { array: audioBuffer.getChannelData(0), samplingRate: audioBuffer.sampleRate };
  }

  const offlineContext = new OfflineAudioContext(1, Math.ceil(audioBuffer.duration * targetRate), targetRate);
  const source = offlineContext.createBufferSource();
  source.buffer = audioBuffer;
  source.connect(offlineContext.destination);
  source.start(0);
  const renderedBuffer = await offlineContext.startRendering();
  return { array: renderedBuffer.getChannelData(0), samplingRate: renderedBuffer.sampleRate };
};

const clearBrowserCaches = async () => {
  if (typeof caches === 'undefined') {
    return;
  }
  const keys = await caches.keys();
  await Promise.all(keys.map((key) => caches.delete(key)));
};

export const createSpeechToTextEngine = (): SpeechToTextEngine => {
  let transcriber: WhisperPipeline | null = null;
  let transformers: TransformersModule | null = null;

  const loadTransformers = async (): Promise<TransformersModule> => {
    if (transformers) {
      return transformers;
    }
    try {
      transformers = (await import('@huggingface/transformers')) as TransformersModule;
      return transformers;
    } catch {
      throw new Error(
        'Speech transcription dependency missing. Install `@huggingface/transformers` and restart.'
      );
    }
  };

  const init = async (options: SpeechToTextInitOptions) => {
    if (transcriber) {
      return;
    }
    const { env, pipeline } = await loadTransformers();

    const hasLocalModelPath = Boolean(options.baseUrl);
    env.allowRemoteModels = options.allowRemoteModels ?? !hasLocalModelPath;
    if (hasLocalModelPath) {
      env.localModelPath = options.baseUrl || '/models';
    }
    env.useBrowserCache = true;
    if (options.wasmPath) {
      env.backends.onnx.wasm.wasmPaths = options.wasmPath;
    }

    const pipe = (await pipeline('automatic-speech-recognition', options.modelId, {
      dtype: 'q8',
      progress_callback: (event) => {
        if (!options.onModelDownloadProgress) {
          return;
        }
        const totalBytesWritten = event.loaded ?? 0;
        const totalBytesExpectedToWrite = event.total ?? 0;
        let progress: number | null = null;
        if (typeof event.progress === 'number') {
          progress = event.progress > 1 ? Math.min(1, event.progress / 100) : Math.max(0, event.progress);
        } else if (totalBytesExpectedToWrite > 0) {
          progress = Math.min(1, totalBytesWritten / totalBytesExpectedToWrite);
        }
        options.onModelDownloadProgress({
          totalBytesWritten,
          totalBytesExpectedToWrite,
          progress,
        });
      },
    })) as WhisperPipeline;
    transcriber = pipe;
  };

  const prefetchModel = async (options: SpeechToTextInitOptions) => {
    await init(options);
  };

  const transcribe = async (input: { blob?: Blob }, options: SpeechToTextTranscribeOptions) => {
    if (!transcriber) {
      throw new Error('Whisper model is not initialized.');
    }
    if (!input.blob) {
      throw new Error('Missing audio blob.');
    }

    const decoded = await decodeAudioBlob(input.blob);
    const language = options.language && options.language !== 'auto' ? options.language : undefined;
    const result = await transcriber(
      { array: decoded.array, sampling_rate: decoded.samplingRate },
      language ? { language } : undefined
    );
    return { text: result?.text?.trim() ?? '' };
  };

  const deleteModelData = async () => {
    await clearBrowserCaches();
    transcriber = null;
  };

  const release = async () => {
    transcriber = null;
  };

  return {
    init,
    prefetchModel,
    transcribe,
    deleteModelData,
    release,
    isReady: () => Boolean(transcriber),
  };
};
