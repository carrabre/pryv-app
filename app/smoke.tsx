import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { useAccount } from '@/providers/AccountProvider';
import { useChat } from '@/hooks/useChat';
import { DEFAULT_MODEL } from '@/constants/models';
import { isPromptFailureError } from '@/utils/promptFailure';

const formatWallet = (wallet?: string) =>
  wallet ? `${wallet.slice(0, 6)}...${wallet.slice(-4)}` : 'none';

export default function SmokeScreen() {
  const { account, userHash, hasResolvedAuth, isAuthenticated, canSignAuthenticatedRequests } =
    useAccount();
  const [events, setEvents] = useState<string[]>([]);
  const startedRef = useRef(false);
  const firstTokenAtRef = useRef<number | null>(null);
  const requestStartedAtRef = useRef<number | null>(null);
  const completedRef = useRef(false);

  const appendEvent = useCallback((message: string) => {
    const line = `${new Date().toISOString()} ${message}`;
    console.log(`[SMOKE] ${line}`);
    setEvents((current) => {
      const next = [...current, line];
      return next.slice(-24);
    });
  }, []);

  const signMessage = useMemo(() => {
    if (!account?.signMessage) {
      return undefined;
    }
    return (message: string) => account.signMessage({ message });
  }, [account]);

  const { buildPromptRequest, sendPromptRequest, status, dataStream, messages, chatId } = useChat({
    userId: userHash || undefined,
    walletAddress: account?.address,
    signMessage,
  });

  useEffect(() => {
    appendEvent(
      `auth resolved=${hasResolvedAuth} authenticated=${isAuthenticated} canSign=${canSignAuthenticatedRequests} userHash=${userHash ? 'present' : 'missing'} wallet=${formatWallet(account?.address)}`
    );
  }, [
    account?.address,
    appendEvent,
    canSignAuthenticatedRequests,
    hasResolvedAuth,
    isAuthenticated,
    userHash,
  ]);

  useEffect(() => {
    appendEvent(`chat status=${status} chatId=${chatId}`);
  }, [appendEvent, chatId, status]);

  useEffect(() => {
    if (!dataStream?.content || !requestStartedAtRef.current) {
      return;
    }

    if (!firstTokenAtRef.current) {
      firstTokenAtRef.current = Date.now();
      appendEvent(
        `first-stream-content elapsedMs=${firstTokenAtRef.current - requestStartedAtRef.current} preview=${JSON.stringify(
          dataStream.content.slice(0, 80)
        )}`
      );
      return;
    }

    appendEvent(`stream-update length=${dataStream.content.length}`);
  }, [appendEvent, dataStream?.content]);

  useEffect(() => {
    if (completedRef.current) {
      return;
    }

    const assistantMessage = [...messages].reverse().find((message) => message.role === 'assistant');
    if (!assistantMessage || !requestStartedAtRef.current) {
      return;
    }

    completedRef.current = true;
    const completedAt = Date.now();
    appendEvent(
      `assistant-finished totalMs=${completedAt - requestStartedAtRef.current} firstTokenMs=${
        firstTokenAtRef.current ? firstTokenAtRef.current - requestStartedAtRef.current : 'none'
      } content=${JSON.stringify(assistantMessage.content)}`
    );
  }, [appendEvent, messages]);

  useEffect(() => {
    if (startedRef.current) {
      return;
    }
    if (!hasResolvedAuth || !isAuthenticated || !canSignAuthenticatedRequests || !userHash) {
      return;
    }

    startedRef.current = true;
    const nonce = Date.now();
    const prompt = `Reply with exactly STREAM_OK_${nonce} and nothing else.`;
    const { promptPayload, userMessage } = buildPromptRequest(prompt, {
      modelId: DEFAULT_MODEL,
    });
    requestStartedAtRef.current = Date.now();
    appendEvent(`sending prompt chatId=${promptPayload.chatId} model=${promptPayload.modelId}`);

    sendPromptRequest({
      promptPayload,
      userMessage,
      preferAsync: false,
    })
      .then((result) => {
        appendEvent(`send resolved mode=${result?.mode || 'none'} jobId=${result?.jobId || 'none'}`);
      })
      .catch((error) => {
        if (isPromptFailureError(error)) {
          appendEvent(
            `send failed userMessage=${JSON.stringify(error.userMessage)} rawMessage=${JSON.stringify(
              error.rawMessage || ''
            )} code=${error.code || 'none'} jobId=${error.jobId || 'none'}`
          );
          return;
        }

        const err = error as Error | undefined;
        appendEvent(
          `send failed name=${err?.name || 'Error'} message=${JSON.stringify(err?.message || 'unknown')}`
        );
      });
  }, [
    appendEvent,
    buildPromptRequest,
    canSignAuthenticatedRequests,
    hasResolvedAuth,
    isAuthenticated,
    sendPromptRequest,
    userHash,
  ]);

  return (
    <View style={styles.container}>
      <Text style={styles.title}>Smoke Test</Text>
      <Text style={styles.subtitle}>
        Runs one authenticated foreground prompt against the configured backend.
      </Text>
      <ScrollView contentContainerStyle={styles.logContainer}>
        {events.map((event, index) => (
          <Text key={`${index}-${event}`} style={styles.logLine}>
            {event}
          </Text>
        ))}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#0b1220',
    paddingTop: 64,
    paddingHorizontal: 20,
    paddingBottom: 24,
  },
  title: {
    color: '#f8fafc',
    fontSize: 24,
    fontWeight: '700',
  },
  subtitle: {
    color: '#94a3b8',
    fontSize: 14,
    lineHeight: 20,
    marginTop: 8,
    marginBottom: 20,
  },
  logContainer: {
    gap: 10,
    paddingBottom: 24,
  },
  logLine: {
    color: '#e2e8f0',
    fontSize: 13,
    lineHeight: 18,
    fontFamily: 'SpaceMono',
  },
});
