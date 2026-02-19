import type { ChatStatus, StreamData } from '@/hooks/useChat';

interface ThinkingAnimationState {
  asyncPending: boolean;
  status: ChatStatus;
  dataStream: StreamData | null;
}

export const shouldShowThinkingAnimation = ({
  asyncPending,
  status,
  dataStream,
}: ThinkingAnimationState): boolean => {
  if (asyncPending) {
    return true;
  }

  if (status === 'submitted') {
    return true;
  }

  if (status !== 'streaming') {
    return false;
  }

  return !dataStream || !dataStream.content;
};
