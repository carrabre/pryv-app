import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Platform } from 'react-native';
import { createSpeechToTextEngine } from '@/lib/speechToText';
import { takePreloadedSpeechToTextEngine } from '@/lib/speechToText/preload';
import type { SpeechToTextDownloadProgress, SpeechToTextEngine } from '@/lib/speechToText/types';
import { DEFAULT_WHISPER_LANGUAGE } from '@/constants/whisperLanguages';

export type SpeechToTextStatus = 'idle' | 'loading' | 'recording' | 'transcribing' | 'error';

type UseSpeechToTextOptions = {
  onTranscription: (text: string) => void;
};

type NativeRecording = {
  prepareToRecordAsync: (options: any) => Promise<void>;
  startAsync: () => Promise<void>;
  stopAndUnloadAsync: () => Promise<void>;
  getURI: () => string | null;
};

type ExpoAudioModule = {
  requestPermissionsAsync: () => Promise<{ granted: boolean }>;
  setAudioModeAsync: (options: { allowsRecordingIOS: boolean; playsInSilentModeIOS: boolean }) => Promise<void>;
  Recording: new () => NativeRecording;
  AndroidOutputFormat: { DEFAULT: unknown };
  AndroidAudioEncoder: { DEFAULT: unknown };
  IOSAudioQuality: { HIGH: unknown };
};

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

const buildRecordingOptions = (audioModule: ExpoAudioModule) => ({
  android: {
    extension: '.wav',
    outputFormat: audioModule.AndroidOutputFormat.DEFAULT,
    audioEncoder: audioModule.AndroidAudioEncoder.DEFAULT,
    sampleRate: 16000,
    numberOfChannels: 1,
    bitRate: 128000,
  },
  ios: {
    extension: '.wav',
    audioQuality: audioModule.IOSAudioQuality.HIGH,
    sampleRate: 16000,
    numberOfChannels: 1,
    bitRate: 128000,
    linearPCMBitDepth: 16,
    linearPCMIsBigEndian: false,
    linearPCMIsFloat: false,
  },
  web: {
    mimeType: 'audio/webm',
    bitsPerSecond: 128000,
  },
});

export const useSpeechToText = ({ onTranscription }: UseSpeechToTextOptions) => {
  const engineRef = useRef<SpeechToTextEngine | null>(null);
  const audioModuleRef = useRef<ExpoAudioModule | null>(null);
  const recordingRef = useRef<NativeRecording | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const recordedChunksRef = useRef<Blob[]>([]);

  const [status, setStatus] = useState<SpeechToTextStatus>('idle');
  const [error, setError] = useState<string | null>(null);
  const [language, setLanguage] = useState(DEFAULT_WHISPER_LANGUAGE);
  const [modelDownloadProgress, setModelDownloadProgress] = useState<SpeechToTextDownloadProgress | null>(null);

  const webModelId = useMemo(() => {
    return process.env.EXPO_PUBLIC_ASR_WEB_MODEL_ID?.trim() || DEFAULT_WEB_MODEL_ID;
  }, []);
  const webModelBaseUrl = useMemo(() => normalizeUrl(process.env.EXPO_PUBLIC_ASR_WEB_MODEL_BASE_URL), []);
  const nativeModelBaseUrl = useMemo(
    () => normalizeUrl(process.env.EXPO_PUBLIC_ASR_MODEL_BASE_URL) || DEFAULT_NATIVE_MODEL_BASE_URL,
    []
  );
  const modelBaseUrl = Platform.OS === 'web' ? webModelBaseUrl : nativeModelBaseUrl;

  const ensureAudioModule = useCallback(async (): Promise<ExpoAudioModule> => {
    if (audioModuleRef.current) {
      return audioModuleRef.current;
    }

    try {
      // eslint-disable-next-line import/no-unresolved
      const mod = await import('expo-av');
      if (!mod?.Audio) {
        throw new Error('expo-av Audio module is unavailable.');
      }
      audioModuleRef.current = mod.Audio as ExpoAudioModule;
      return audioModuleRef.current;
    } catch {
      throw new Error(
        'Audio recording dependency missing. Install `expo-av` (`npx expo install expo-av`) and rebuild.'
      );
    }
  }, []);

  const ensureEngineReady = useCallback(async () => {
    if (!engineRef.current) {
      engineRef.current = takePreloadedSpeechToTextEngine() || createSpeechToTextEngine();
    }
    if (engineRef.current.isReady()) {
      return;
    }

    const isWeb = Platform.OS === 'web';
    await engineRef.current.init({
      modelId: isWeb ? webModelId : DEFAULT_NATIVE_MODEL_ID,
      baseUrl: isWeb ? webModelBaseUrl : nativeModelBaseUrl,
      wasmPath: isWeb && webModelBaseUrl ? `${webModelBaseUrl}/wasm/` : undefined,
      modelFileName: isWeb ? undefined : DEFAULT_NATIVE_MODEL_FILE,
      allowRemoteModels: isWeb ? !webModelBaseUrl : undefined,
      onModelDownloadProgress: (progress) => setModelDownloadProgress(progress),
    });
  }, [nativeModelBaseUrl, webModelBaseUrl, webModelId]);

  const startRecording = useCallback(async () => {
    if (status !== 'idle' && status !== 'error') {
      return;
    }
    setError(null);
    if (status === 'error') {
      setStatus('idle');
    }

    if (Platform.OS === 'web') {
      if (!navigator?.mediaDevices?.getUserMedia) {
        setStatus('error');
        setError('Microphone access is not available in this browser.');
        return;
      }
      if (typeof MediaRecorder === 'undefined') {
        setStatus('error');
        setError('Audio recording is not supported in this browser.');
        return;
      }
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      mediaStreamRef.current = stream;
      const recorder = new MediaRecorder(stream);
      mediaRecorderRef.current = recorder;
      recordedChunksRef.current = [];
      recorder.ondataavailable = (event) => {
        if (event.data?.size) {
          recordedChunksRef.current.push(event.data);
        }
      };
      recorder.start();
      setStatus('recording');
      return;
    }

    const audioModule = await ensureAudioModule();
    const permission = await audioModule.requestPermissionsAsync();
    if (!permission.granted) {
      setStatus('error');
      setError('Microphone permission denied.');
      return;
    }

    await audioModule.setAudioModeAsync({
      allowsRecordingIOS: true,
      playsInSilentModeIOS: true,
    });

    const recording = new audioModule.Recording();
    await recording.prepareToRecordAsync(buildRecordingOptions(audioModule));
    await recording.startAsync();
    recordingRef.current = recording;
    setStatus('recording');
  }, [ensureAudioModule, status]);

  const stopRecording = useCallback(async () => {
    if (status !== 'recording') {
      return;
    }

    try {
      if (Platform.OS === 'web') {
        const recorder = mediaRecorderRef.current;
        if (!recorder) {
          throw new Error('Recorder not initialized.');
        }
        const blob = await new Promise<Blob>((resolve) => {
          recorder.onstop = () => {
            const chunks = recordedChunksRef.current;
            recordedChunksRef.current = [];
            resolve(new Blob(chunks, { type: recorder.mimeType || 'audio/webm' }));
          };
          recorder.stop();
        });
        mediaStreamRef.current?.getTracks().forEach((track) => track.stop());
        mediaStreamRef.current = null;
        mediaRecorderRef.current = null;

        setModelDownloadProgress(null);
        setStatus('loading');
        await ensureEngineReady();
        setModelDownloadProgress(null);
        setStatus('transcribing');
        const result = await engineRef.current!.transcribe(
          { blob },
          { language, task: 'transcribe' }
        );
        if (result.text) {
          onTranscription(result.text);
        }
        setStatus('idle');
        return;
      }

      const recording = recordingRef.current;
      if (!recording) {
        throw new Error('Recording not initialized.');
      }
      await recording.stopAndUnloadAsync();
      const uri = recording.getURI();
      recordingRef.current = null;

      setModelDownloadProgress(null);
      setStatus('loading');
      await ensureEngineReady();
      setModelDownloadProgress(null);
      setStatus('transcribing');
      const result = await engineRef.current!.transcribe(
        { uri: uri || undefined },
        { language, task: 'transcribe' }
      );
      if (result.text) {
        onTranscription(result.text);
      }
      setStatus('idle');
    } catch (err) {
      setModelDownloadProgress(null);
      setStatus('error');
      setError(err instanceof Error ? err.message : 'Failed to transcribe audio.');
    }
  }, [ensureEngineReady, language, onTranscription, status]);

  const cancelRecording = useCallback(async () => {
    if (Platform.OS === 'web') {
      mediaRecorderRef.current?.stop();
      mediaStreamRef.current?.getTracks().forEach((track) => track.stop());
      mediaRecorderRef.current = null;
      mediaStreamRef.current = null;
      recordedChunksRef.current = [];
    } else if (recordingRef.current) {
      try {
        await recordingRef.current.stopAndUnloadAsync();
      } catch {
        // Ignore cleanup errors.
      }
      recordingRef.current = null;
    }
    setStatus('idle');
  }, []);

  const deleteModelData = useCallback(async () => {
    if (!engineRef.current) {
      engineRef.current = createSpeechToTextEngine();
    }
    await engineRef.current.deleteModelData();
  }, []);

  useEffect(() => {
    return () => {
      void cancelRecording();
      void engineRef.current?.release();
    };
  }, [cancelRecording]);

  return {
    status,
    error,
    language,
    modelDownloadProgress,
    setLanguage,
    startRecording,
    stopRecording,
    cancelRecording,
    deleteModelData,
    modelBaseUrl,
  };
};
