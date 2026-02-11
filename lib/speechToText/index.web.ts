import { env, pipeline } from '@huggingface/transformers';
import type { SpeechToTextEngine, SpeechToTextInitOptions, SpeechToTextTranscribeOptions } from './types';

type WhisperPipeline = (audio: { array: Float32Array; sampling_rate: number }, options?: { language?: string }) => Promise<{ text: string }>;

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

  const init = async (options: SpeechToTextInitOptions) => {
    if (transcriber) {
      return;
    }

    env.allowRemoteModels = false;
    env.localModelPath = options.baseUrl || '/models';
    env.useBrowserCache = true;
    if (options.wasmPath) {
      env.backends.onnx.wasm.wasmPaths = options.wasmPath;
    }

    const pipe = (await pipeline('automatic-speech-recognition', options.modelId, {
      dtype: 'q8',
    })) as WhisperPipeline;
    transcriber = pipe;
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
    transcribe,
    deleteModelData,
    release,
    isReady: () => Boolean(transcriber),
  };
};
