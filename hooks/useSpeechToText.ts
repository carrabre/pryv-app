import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Platform } from 'react-native';
import { Audio } from 'expo-av';
import { createSpeechToTextEngine } from '@/lib/speechToText';
import type { SpeechToTextEngine } from '@/lib/speechToText/types';
import { DEFAULT_WHISPER_LANGUAGE } from '@/constants/whisperLanguages';

export type SpeechToTextStatus = 'idle' | 'loading' | 'recording' | 'transcribing' | 'error';

type UseSpeechToTextOptions = {
  onTranscription: (text: string) => void;
};

const recordingOptions: Audio.RecordingOptions = {
  android: {
    extension: '.wav',
    outputFormat: Audio.AndroidOutputFormat.DEFAULT,
    audioEncoder: Audio.AndroidAudioEncoder.DEFAULT,
    sampleRate: 16000,
    numberOfChannels: 1,
    bitRate: 128000,
  },
  ios: {
    extension: '.wav',
    audioQuality: Audio.IOSAudioQuality.HIGH,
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
};

export const useSpeechToText = ({ onTranscription }: UseSpeechToTextOptions) => {
  const engineRef = useRef<SpeechToTextEngine | null>(null);
  const recordingRef = useRef<Audio.Recording | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const recordedChunksRef = useRef<Blob[]>([]);

  const [status, setStatus] = useState<SpeechToTextStatus>('idle');
  const [error, setError] = useState<string | null>(null);
  const [language, setLanguage] = useState(DEFAULT_WHISPER_LANGUAGE);

  const modelBaseUrl = useMemo(() => {
    return process.env.EXPO_PUBLIC_ASR_MODEL_BASE_URL || (Platform.OS === 'web' ? '/models' : undefined);
  }, []);

  const ensureEngineReady = useCallback(async () => {
    if (!engineRef.current) {
      engineRef.current = createSpeechToTextEngine();
    }
    if (engineRef.current.isReady()) {
      return;
    }

    const baseUrl = modelBaseUrl;
    if (!baseUrl) {
      throw new Error('Speech model base URL is not configured.');
    }
    const normalizedBase = baseUrl.replace(/\/$/, '');
    await engineRef.current.init({
      modelId: Platform.OS === 'web' ? 'Xenova/whisper-base' : 'ggml-base',
      baseUrl: normalizedBase,
      wasmPath: Platform.OS === 'web' ? `${normalizedBase}/wasm/` : undefined,
      modelFileName: Platform.OS === 'web' ? undefined : 'ggml-base.bin',
    });
  }, [modelBaseUrl]);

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

    const permission = await Audio.requestPermissionsAsync();
    if (!permission.granted) {
      setStatus('error');
      setError('Microphone permission denied.');
      return;
    }

    await Audio.setAudioModeAsync({
      allowsRecordingIOS: true,
      playsInSilentModeIOS: true,
    });

    const recording = new Audio.Recording();
    await recording.prepareToRecordAsync(recordingOptions);
    await recording.startAsync();
    recordingRef.current = recording;
    setStatus('recording');
  }, [status]);

  const stopRecording = useCallback(async () => {
    if (status !== 'recording') {
      return;
    }
    setStatus('transcribing');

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

        await ensureEngineReady();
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

      await ensureEngineReady();
      const result = await engineRef.current!.transcribe(
        { uri: uri || undefined },
        { language, task: 'transcribe' }
      );
      if (result.text) {
        onTranscription(result.text);
      }
      setStatus('idle');
    } catch (err) {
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
    setLanguage,
    startRecording,
    stopRecording,
    cancelRecording,
    deleteModelData,
    modelBaseUrl,
  };
};
