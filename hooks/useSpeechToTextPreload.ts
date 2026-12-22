import { useCallback, useEffect, useRef } from 'react';
import { AppState, Platform, type AppStateStatus } from 'react-native';
import { isSpeechToTextModelPreloaded, preloadSpeechToTextModel } from '@/lib/speechToText/preload';
import { VoiceModelRefusedError } from '@/lib/speechToText/voiceModel';

const INITIAL_PRELOAD_DELAY_MS = 0;
const RETRY_PRELOAD_DELAY_MS = 30000;

const isPreloadEnabled = (): boolean =>
  Platform.OS !== 'web' &&
  (process.env.EXPO_PUBLIC_ASR_PRELOAD_ON_START || 'true').toLowerCase() !== 'false';

export function useSpeechToTextPreload(enabled: boolean): void {
  const preloadingRef = useRef(false);
  const refusedRef = useRef(false);
  const retryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearRetryTimer = useCallback(() => {
    if (!retryTimerRef.current) {
      return;
    }
    clearTimeout(retryTimerRef.current);
    retryTimerRef.current = null;
  }, []);

  const maybePreload = useCallback(
    async (reason: string) => {
      if (!enabled || !isPreloadEnabled()) {
        return;
      }
      if (preloadingRef.current || refusedRef.current || isSpeechToTextModelPreloaded()) {
        return;
      }

      preloadingRef.current = true;
      try {
        await preloadSpeechToTextModel();
        clearRetryTimer();
      } catch (error) {
        clearRetryTimer();
        refusedRef.current = error instanceof VoiceModelRefusedError;
        if (refusedRef.current) return;
        retryTimerRef.current = setTimeout(() => {
          void maybePreload('retry');
        }, RETRY_PRELOAD_DELAY_MS);
      } finally {
        preloadingRef.current = false;
      }
    },
    [clearRetryTimer, enabled]
  );

  useEffect(() => {
    if (!enabled || !isPreloadEnabled()) {
      return;
    }

    const initialTimer = setTimeout(() => {
      void maybePreload('initial');
    }, INITIAL_PRELOAD_DELAY_MS);

    const onAppStateChange = (nextState: AppStateStatus) => {
      if (nextState === 'active') {
        void maybePreload('active');
      } else if (nextState === 'background') {
        // Best-effort: if preload has not started yet, kick it off before suspension.
        void maybePreload('background');
      }
    };

    const subscription = AppState.addEventListener('change', onAppStateChange);
    return () => {
      clearTimeout(initialTimer);
      clearRetryTimer();
      subscription.remove();
    };
  }, [clearRetryTimer, enabled, maybePreload]);
}
