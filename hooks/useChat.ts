/**
 * Chat Hook
 * Manages chat messages and streaming
 */

import { useState, useRef, useCallback, useEffect } from 'react';
import {
  streamNdjson,
  type NdjsonHttpError,
  isRecoverableNdjsonTransportError,
} from '@/utils/ndjson';
import { diagLog } from '@/utils/diagnostics';
import { buildTeeEnclaveUrl, MAX_VIDEO_FILES, MAX_VISION_IMAGES } from '@/constants/api';
import {
  attachWalletQueryAuth,
  buildApiHeaders,
  buildAuthMessage,
  buildWalletAuthHeaders,
  generateId,
  generateUuid,
} from '@/utils/api';
import type { ModelId } from '@/constants/models';
import {
  DEFAULT_MODEL,
  getModel,
  isVisionModel,
  supportsPdf,
  supportsWebSearch as modelSupportsWebSearch,
  supportsVideo,
  ensureVisionModel,
  DEFAULT_PDF_MODEL,
  DEFAULT_WEB_SEARCH_MODEL,
  DEFAULT_VIDEO_MODEL,
} from '@/constants/models';
import { buildAttachmentPlaceholder } from '@/utils/attachmentPlaceholders';
import type { Attachment } from '@/utils/attachments';
import type { PiiSettings } from '@/constants/pii';
import { DEFAULT_PII_SETTINGS } from '@/constants/pii';
import type { PromptRequest, PromptRequestBase } from '@/lib/pii/types';
import { dedupeMessagesById } from '@/utils/chatHydration';
import {
  hydrateContentWithPii,
  summarizePiiPlaceholders,
  type PiiSegment,
  type DetectedPiiEntity,
} from '@/utils/piiSegments';
import { hapticError, hapticHeavy, hapticLight, hapticMedium } from '@/utils/haptics';
import {
  createPromptFailureError,
  isPromptFailureError,
  normalizePromptFailure,
  type PromptFailureInfo,
} from '@/utils/promptFailure';

export type { PiiSegment, DetectedPiiEntity } from '@/utils/piiSegments';

export interface PiiRedactionCount {
  entityType: DetectedPiiEntity;
  label: string;
  count: number;
}

const extractPdfBase64 = (dataUrl: string) => {
  const [, base64] = dataUrl.split(',');
  return base64 || dataUrl;
};

const NO_SPACE_BEFORE_CHARS = new Set([',', '.', '!', '?', ':', ';', ')', ']', '}', '%']);
const NO_SPACE_AFTER_CHARS = new Set(['(', '[', '{']);
const CONTRACTION_PATTERN = /^['’](s|re|ve|d|ll|m|t)\b/i;

/**
 * The backend streams NDJSON as `{ w: [...] }` where each entry is a text token.
 * Some providers include leading whitespace in tokens (e.g. `" world"`), others don't.
 * This appends tokens in a way that preserves provider-intended whitespace while still
 * preventing "Helloworld" when tokens don't contain spaces.
 */
const appendStreamTokens = (current: string, tokens: string[]): string => {
  let out = current ?? '';

  for (const rawToken of tokens) {
    const token = String(rawToken ?? '');
    if (!token) continue;

    if (!out) {
      out = token;
      continue;
    }

    const lastChar = out.charAt(out.length - 1);
    const nextChar = token.charAt(0);

    const prevEndsWithWhitespace = /\s/.test(lastChar);
    const nextStartsWithWhitespace = /^\s/.test(token);
    const nextIsContraction = CONTRACTION_PATTERN.test(token);
    const prevDisallowsSpaceAfter = NO_SPACE_AFTER_CHARS.has(lastChar);
    const nextDisallowsSpaceBefore = NO_SPACE_BEFORE_CHARS.has(nextChar);

    const shouldInsertSpace =
      !prevEndsWithWhitespace &&
      !nextStartsWithWhitespace &&
      !prevDisallowsSpaceAfter &&
      !nextDisallowsSpaceBefore &&
      !nextIsContraction;

    out += (shouldInsertSpace ? ' ' : '') + token;
  }

  return out;
};

/**
 * Markdown renderers typically won't linkify URLs inside fenced code blocks.
 * This unwraps code fences ONLY when the fence contains a link (or link markdown) and nothing else.
 * Real code blocks are preserved.
 */
const unwrapLinkOnlyCodeFences = (content: string): string => {
  if (!content || !content.includes('```')) {
    return content;
  }

  const isBareUrl = (value: string) =>
    /^(https?:\/\/\S+|www\.\S+)$/i.test(value.trim());
  const isMarkdownLink = (value: string) =>
    /^\[[^\]]+\]\(((https?:\/\/|www\.)[^)\s]+)\)$/i.test(value.trim());

  return content.replace(/```[a-zA-Z0-9_-]*\n([\s\S]*?)\n```/g, (_match, inner: string) => {
    const trimmed = String(inner ?? '').trim();
    if (!trimmed) {
      return _match;
    }

    // Allow a single line, or multiple lines that are each link-like (common with wrapped markdown output).
    const lines = trimmed
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean);

    if (lines.length === 0) {
      return _match;
    }

    const allLinky = lines.every((line) => isBareUrl(line) || isMarkdownLink(line));
    if (!allLinky) {
      return _match;
    }

    return `${lines.join('\n')}\n`;
  });
};

/**
 * Build condensed context from previous messages
 * Takes the last 5 messages and formats them as a readable string
 */
const buildCondensedContext = (messages: ChatMessage[]): string => {
  if (!messages || messages.length === 0) {
    return '';
  }

  // Get the last 5 messages
  const recentMessages = messages.slice(-5);

  // Format each message as "Role: content"
  return recentMessages
    .map((msg) => {
      const role = msg.role === 'user' ? 'User' : 'Assistant';
      const replacements = msg.metadata?.piiParameters;
      const content =
        replacements && Object.keys(replacements).length > 0
          ? hydrateContentWithPii(msg.content, replacements).text
          : msg.content;
      return `${role}: ${content}`;
    })
    .join('\n');
};

export interface ChatMessageMetadata {
  assistantMessageId?: string;
  piiParameters?: Record<string, string>;
  piiSegments?: PiiSegment[];
  /**
   * Summary of what PII types were redacted (type + count).
   * This is safe to display because it does not include raw PII values.
   */
  piiRedactionCounts?: PiiRedactionCount[];
  geminiMetadata?: Record<string, any>;
  xaiMetadata?: Record<string, any>;
  stoppedEarly?: boolean;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  createdAt: number;
  attachments?: Attachment[];
  metadata?: ChatMessageMetadata;
}

export type ChatStatus = 'ready' | 'submitted' | 'streaming' | 'error';

export interface StreamData {
  messageId: string;
  content: string;
  piiSegments?: PiiSegment[];
  piiRedactionCounts?: PiiRedactionCount[];
}

export interface UsageLimitInfo {
  limitReached: boolean;
  daysUntilReset?: number;
  timeUntilReset?: number;
  tier?: string;
  usdLeftInPeriod?: number;
  usdSpentInPeriod?: number;
}

interface PromptJobSnapshot {
  jobId: string;
  requestId: string;
  userId: string;
  chatId: string;
  status: 'queued' | 'running' | 'completed' | 'failed' | string;
  assistantMessageId?: string;
  output?: string;
  createdAt: number;
  updatedAt: number;
  error?:
    | {
        code?: string | null;
        message?: string | null;
      }
    | string
    | null;
}

export interface PromptEntitlementState {
  state: 'subscription_required' | 'subscription_check_failed';
  code?: string;
  uiState?: string;
  message: string;
}

export interface UseChatOptions {
  id?: string;
  userId?: string;
  walletAddress?: string;
  signMessage?: (message: string) => Promise<string>;
  isNewChat?: boolean;
  onFinish?: (message: ChatMessage, info: { chatId: string }) => void;
  onRequestMeta?: (meta: { requestId: string; chatId: string }) => void;
  onJobMeta?: (meta: {
    requestId: string;
    chatId: string;
    jobId?: string;
    assistantMessageId?: string;
  }) => void;
}

export interface AskAiOptions {
  modelId?: ModelId;
  attachments?: Attachment[];
  webSearch?: boolean;
  piiSettings?: PiiSettings;
}

export interface BuildPromptResult {
  promptPayload: PromptRequestBase;
  userMessage: ChatMessage;
  sanitizedPiiSettings: PiiSettings;
}

export interface SendPromptOptions {
  promptPayload: PromptRequest;
  userMessage: ChatMessage;
  requestId?: string;
  preferAsync?: boolean;
}

export type SendPromptResult =
  | { mode: 'stream'; requestId: string; chatId: string; jobId?: string }
  | { mode: 'async'; requestId: string; chatId: string; jobId?: string }
  | { mode: 'pending_recovery'; requestId: string; chatId: string; jobId?: string };

export interface ResumePendingRequestOptions {
  requestId: string;
  chatId: string;
  jobId?: string;
  assistantMessageId?: string;
  userMessageId?: string;
  startedAt?: number;
}

export type ResumePendingRequestResult =
  | {
      kind: 'resumed_stream';
      requestId: string;
      chatId: string;
      jobId?: string;
    }
  | {
      kind: 'completed';
      requestId: string;
      chatId: string;
      jobId?: string;
      message?: ChatMessage;
    }
  | {
      kind: 'needs_reconcile';
      requestId: string;
      chatId: string;
      jobId?: string;
    }
  | {
      kind: 'failed';
      requestId: string;
      chatId: string;
      jobId?: string;
      failure: PromptFailureInfo;
    };

export interface UseChatReturn {
  messages: ChatMessage[];
  status: ChatStatus;
  dataStream: StreamData | null;
  chatId: string;
  limitInfo: UsageLimitInfo | null;
  entitlementState: PromptEntitlementState | null;
  askAi: (prompt: string, options?: AskAiOptions) => Promise<void>;
  buildPromptRequest: (prompt: string, options?: AskAiOptions) => BuildPromptResult;
  sendPromptRequest: (options: SendPromptOptions) => Promise<SendPromptResult | void>;
  resumePendingRequest: (
    options: ResumePendingRequestOptions
  ) => Promise<ResumePendingRequestResult>;
  stop: () => void;
  reload: () => void;
  setMessages: React.Dispatch<React.SetStateAction<ChatMessage[]>>;
  loadChat: (newChatId: string, messages: ChatMessage[]) => void;
  startNewChat: () => void;
  clearLimitInfo: () => void;
  clearEntitlementState: () => void;
}

export function useChat({
  id,
  userId,
  walletAddress,
  signMessage,
  isNewChat = false,
  onFinish,
  onRequestMeta,
  onJobMeta,
}: UseChatOptions = {}): UseChatReturn {
  const [chatId, setChatId] = useState<string>(id || generateId());
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [status, setStatus] = useState<ChatStatus>('ready');
  const [dataStream, setDataStream] = useState<StreamData | null>(null);
  const [limitInfo, setLimitInfo] = useState<UsageLimitInfo | null>(null);
  const [entitlementState, setEntitlementState] = useState<PromptEntitlementState | null>(null);
  const controllerRef = useRef<AbortController | null>(null);
  const stopActiveRequestRef = useRef<(() => void) | null>(null);
  const lastPromptRef = useRef<string>('');
  const activeChatIdRef = useRef(chatId);
  const requestTokenRef = useRef(0);
  const identityKey = `${userId || ''}:${walletAddress?.toLowerCase() || ''}`;
  const identityKeyRef = useRef(identityKey);

  const clearLimitInfo = useCallback(() => {
    setLimitInfo(null);
  }, []);

  const clearEntitlementState = useCallback(() => {
    setEntitlementState(null);
  }, []);

  useEffect(() => {
    activeChatIdRef.current = chatId;
  }, [chatId]);

  useEffect(() => {
    if (identityKeyRef.current === identityKey) {
      return;
    }

    identityKeyRef.current = identityKey;
    console.log('🔄 [CHAT] Auth identity changed, resetting chat state');

    // Invalidate and abort anything still tied to the previous identity.
    requestTokenRef.current += 1;
    controllerRef.current?.abort();
    controllerRef.current = null;
    stopActiveRequestRef.current = null;

    const nextChatId = generateId();
    activeChatIdRef.current = nextChatId;
    setChatId(nextChatId);
    setMessages([]);
    setStatus('ready');
    setDataStream(null);
    setLimitInfo(null);
    setEntitlementState(null);
    lastPromptRef.current = '';
  }, [identityKey]);

  const buildPromptRequest = useCallback(
    (prompt: string, options: AskAiOptions = {}): BuildPromptResult => {
      const {
        modelId = DEFAULT_MODEL,
        attachments = [],
        webSearch = false,
        piiSettings,
      } = options;

      if (!userId || userId.length < 10) {
        throw new Error('Cannot send prompt: userId not ready');
      }

      const trimmedPrompt = prompt.trim();
      const hasAttachments = attachments.length > 0;
      const requestPrompt =
        trimmedPrompt || (hasAttachments ? buildAttachmentPlaceholder(attachments) : trimmedPrompt);
      const userMessage: ChatMessage = {
        id: generateUuid(),
        role: 'user',
        content: trimmedPrompt,
        createdAt: Date.now(),
        attachments: attachments.length > 0 ? attachments : undefined,
      };

      const sanitizedPiiSettings: PiiSettings = piiSettings
        ? {
            skipAll: piiSettings.skipAll,
            entities: [...piiSettings.entities],
          }
        : {
            skipAll: DEFAULT_PII_SETTINGS.skipAll,
            entities: [...DEFAULT_PII_SETTINGS.entities],
          };

      const hasImages = attachments.some((a) => a.type === 'image');
      const hasPdfs = attachments.some((a) => a.type === 'pdf');
      const hasVideos = attachments.some((a) => a.type === 'video');

      if (hasVideos) {
        if (!sanitizedPiiSettings.skipAll) {
          console.log('🛡️ [CHAT] Forcing PII redaction OFF for video upload');
        }
        sanitizedPiiSettings.skipAll = true;
      }

      const piiEntities = sanitizedPiiSettings.skipAll
        ? undefined
        : sanitizedPiiSettings.entities;
      const skipPiiRedaction = sanitizedPiiSettings.skipAll ? true : undefined;
      let effectiveModelId = modelId;

      if (hasImages && !isVisionModel(effectiveModelId)) {
        effectiveModelId = ensureVisionModel(modelId);
        console.log(`🔄 [CHAT] Auto-switched to ${getModel(effectiveModelId).name} for image support`);
      }

      if (hasPdfs && !supportsPdf(effectiveModelId)) {
        effectiveModelId = DEFAULT_PDF_MODEL;
        console.log(`🔄 [CHAT] Auto-switched to ${getModel(effectiveModelId).name} for PDF support`);
      }

      if (webSearch && !modelSupportsWebSearch(effectiveModelId)) {
        effectiveModelId = DEFAULT_WEB_SEARCH_MODEL;
        console.log(`🔄 [CHAT] Auto-switched to ${getModel(effectiveModelId).name} for web search support`);
      }

      if (hasVideos && !supportsVideo(effectiveModelId)) {
        effectiveModelId = DEFAULT_VIDEO_MODEL;
        console.log(`🔄 [CHAT] Auto-switched to ${getModel(effectiveModelId).name} for video support`);
      }

      const model = getModel(effectiveModelId);

      const imageAttachments = attachments
        .filter((a) => a.type === 'image' && a.dataUrl)
        .slice(0, MAX_VISION_IMAGES)
        .map((a) => ({
          url: a.dataUrl as string,
          detail: 'auto' as const,
        }));

      if (attachments.filter((a) => a.type === 'image').length > MAX_VISION_IMAGES) {
        console.warn('⚠️ [CHAT] Too many images attached, trimming to server limit');
      }

      const pdfAttachments = attachments
        .filter((a) => a.type === 'pdf' && a.dataUrl)
        .map((a) => ({
          base64: extractPdfBase64(a.dataUrl as string),
          fileName: a.name,
        }));

      const csvAttachments = attachments
        .filter((a) => a.type === 'csv' && typeof a.text === 'string')
        .map((a) => ({
          fileName: a.name,
          text: a.text as string,
          rowCount: a.rowCount,
          columnCount: a.columnCount,
          delimiter: a.delimiter,
        }));

      const tools = webSearch && modelSupportsWebSearch(effectiveModelId)
        ? ['web_search']
        : undefined;

      const condensedContext = buildCondensedContext(messages);

      const promptPayload: PromptRequestBase = {
        context: condensedContext,
        message: {
          id: userMessage.id,
          content: requestPrompt,
          role: 'user' as const,
          createdAt: userMessage.createdAt,
        },
        modelId: effectiveModelId,
        provider: model.provider,
        userId,
        chatId,
        noSave: false,
        skipPiiRedaction,
        piiEntities,
        tools,
        images: imageAttachments.length > 0 ? imageAttachments : undefined,
        pdfs: pdfAttachments.length > 0 ? pdfAttachments : undefined,
        csvs: csvAttachments.length > 0 ? csvAttachments : undefined,
      };

      return {
        promptPayload,
        userMessage,
        sanitizedPiiSettings,
      };
    },
    [chatId, messages, userId]
  );

  const buildPromptReadRequest = useCallback(
    async (path: string, searchParams?: Record<string, string | undefined>) => {
      const url = buildTeeEnclaveUrl(path);
      if (!url) {
        throw new Error('TEE enclave URL not configured');
      }

      const resolvedWalletAddress = walletAddress?.trim();
      if (!resolvedWalletAddress) {
        throw new Error('Cannot read prompt job: walletAddress not ready');
      }
      if (!signMessage) {
        throw new Error('Cannot read prompt job: signMessage not available');
      }

      const requestUrl = new URL(url);
      Object.entries(searchParams || {}).forEach(([key, value]) => {
        if (typeof value === 'string' && value.trim()) {
          requestUrl.searchParams.set(key, value);
        }
      });

      const readAuthMessage = buildAuthMessage('prompt_job_read');
      const readSignature = await signMessage(readAuthMessage);
      attachWalletQueryAuth(
        requestUrl,
        resolvedWalletAddress,
        readAuthMessage,
        readSignature
      );

      return {
        url: requestUrl.toString(),
        headers: {
          'Content-Type': 'application/json',
          'X-Request-Id': generateUuid(),
          ...(buildWalletAuthHeaders(
            resolvedWalletAddress,
            readAuthMessage,
            readSignature
          ) as Record<string, string>),
        },
      };
    },
    [signMessage, walletAddress]
  );

  const fetchPromptJobSnapshot = useCallback(
    async (
      path: string,
      searchParams?: Record<string, string | undefined>,
      signal?: AbortSignal
    ): Promise<PromptJobSnapshot | null> => {
      const { url, headers } = await buildPromptReadRequest(path, searchParams);
      const res = await fetch(url, {
        method: 'GET',
        headers,
        signal,
      });

      if (res.status === 404) {
        return null;
      }

      const text = await res.text();
      if (!res.ok) {
        throw new Error(`Failed to load prompt job (${res.status})`);
      }

      return JSON.parse(text) as PromptJobSnapshot;
    },
    [buildPromptReadRequest]
  );

  type ResumePendingRequestRuntime = {
    controller: AbortController;
    isChatActive: () => boolean;
    isRequestActive: () => boolean;
    setStatusIfActive: (nextStatus: ChatStatus) => void;
    consumeNdjsonStream: (
      ndjsonStream: AsyncGenerator<{ [key: string]: any }>
    ) => Promise<void>;
    onSnapshotCompleted: (snapshot: PromptJobSnapshot) => ChatMessage | null | void;
  };

  const resumePendingRequestInternal = useCallback(
    async (
      options: ResumePendingRequestOptions,
      runtime: ResumePendingRequestRuntime
    ): Promise<ResumePendingRequestResult> => {
      const resolvedRequestId = String(options.requestId || '').trim();
      const requestChatId = String(options.chatId || '').trim();
      const resolvedUserId = String(userId || '').trim();
      let resumedJobId = String(options.jobId || '').trim() || undefined;

      if (!resolvedRequestId || !requestChatId || !resolvedUserId) {
        return {
          kind: 'needs_reconcile',
          requestId: resolvedRequestId,
          chatId: requestChatId,
          jobId: resumedJobId,
        };
      }

      runtime.setStatusIfActive('submitted');
      void diagLog('chat.request.resume_lookup_start', {
        chatId: requestChatId,
        requestId: resolvedRequestId,
        jobId: resumedJobId,
      });

      const lookupStartAt = Date.now();
      const lookupDelayMs = [150, 250, 500, 750, 1000, 1500, 2000, 2500];
      let snapshot: PromptJobSnapshot | null = null;

      for (const delayMs of lookupDelayMs) {
        if (
          !runtime.isChatActive() ||
          !runtime.isRequestActive() ||
          runtime.controller.signal.aborted
        ) {
          return {
            kind: 'needs_reconcile',
            requestId: resolvedRequestId,
            chatId: requestChatId,
            jobId: resumedJobId,
          };
        }

        try {
          snapshot = resumedJobId
            ? await fetchPromptJobSnapshot(
                `/prompt/jobs/${encodeURIComponent(resumedJobId)}`,
                { userId: resolvedUserId },
                runtime.controller.signal
              )
            : await fetchPromptJobSnapshot(
                `/prompt/requests/${encodeURIComponent(resolvedRequestId)}`,
                { userId: resolvedUserId },
                runtime.controller.signal
              );
        } catch (error) {
          const errorName =
            error && typeof error === 'object'
              ? String((error as { name?: string }).name || '')
              : '';

          if (errorName === 'AbortError') {
            return {
              kind: 'needs_reconcile',
              requestId: resolvedRequestId,
              chatId: requestChatId,
              jobId: resumedJobId,
            };
          }

          void diagLog('chat.request.resume_lookup_error', {
            chatId: requestChatId,
            requestId: resolvedRequestId,
            jobId: resumedJobId,
            errorMessage:
              error instanceof Error ? error.message : 'resume_lookup_failed',
          });
          return {
            kind: 'needs_reconcile',
            requestId: resolvedRequestId,
            chatId: requestChatId,
            jobId: resumedJobId,
          };
        }

        if (snapshot) {
          break;
        }

        await new Promise((resolve) => setTimeout(resolve, delayMs));
      }

      if (!snapshot) {
        void diagLog('chat.request.resume_lookup_missing', {
          chatId: requestChatId,
          requestId: resolvedRequestId,
          jobId: resumedJobId,
          msSinceStart: Date.now() - lookupStartAt,
        });
        return {
          kind: 'needs_reconcile',
          requestId: resolvedRequestId,
          chatId: requestChatId,
          jobId: resumedJobId,
        };
      }

      resumedJobId = snapshot.jobId || resumedJobId;
      onJobMeta?.({
        requestId: resolvedRequestId,
        chatId: requestChatId,
        jobId: snapshot.jobId,
        assistantMessageId: snapshot.assistantMessageId,
      });

      void diagLog('chat.request.resume_lookup_hit', {
        chatId: requestChatId,
        requestId: resolvedRequestId,
        jobId: resumedJobId,
        status: snapshot.status,
        outputLength: snapshot.output?.length ?? 0,
        msSinceStart: Date.now() - lookupStartAt,
      });

      if (snapshot.status === 'failed') {
        return {
          kind: 'failed',
          requestId: resolvedRequestId,
          chatId: requestChatId,
          jobId: resumedJobId,
          failure: normalizePromptFailure({
            snapshot,
            requestId: resolvedRequestId,
            jobId: resumedJobId,
          }),
        };
      }

      if (snapshot.status === 'completed') {
        const completedMessage = runtime.onSnapshotCompleted(snapshot) || undefined;
        return {
          kind: 'completed',
          requestId: resolvedRequestId,
          chatId: requestChatId,
          jobId: resumedJobId,
          message: completedMessage || undefined,
        };
      }

      let readRequest: Awaited<ReturnType<typeof buildPromptReadRequest>>;
      try {
        readRequest = await buildPromptReadRequest(
          `/prompt/jobs/${encodeURIComponent(snapshot.jobId)}/stream`,
          { userId: resolvedUserId }
        );
      } catch (error) {
        void diagLog('chat.request.resume_stream_unavailable', {
          chatId: requestChatId,
          requestId: resolvedRequestId,
          jobId: resumedJobId,
          errorMessage:
            error instanceof Error ? error.message : 'resume_stream_unavailable',
        });
        return {
          kind: 'needs_reconcile',
          requestId: resolvedRequestId,
          chatId: requestChatId,
          jobId: resumedJobId,
        };
      }

      runtime.setStatusIfActive('streaming');
      void diagLog('chat.request.resume_stream_start', {
        chatId: requestChatId,
        requestId: resolvedRequestId,
        jobId: snapshot.jobId,
        outputLength: snapshot.output?.length ?? 0,
      });

      try {
        await runtime.consumeNdjsonStream(
          streamNdjson(
            readRequest.url,
            {
              method: 'GET',
              headers: readRequest.headers,
              signal: runtime.controller.signal,
            },
            { requestId: resolvedRequestId }
          )
        );
      } catch (error) {
        const aborted =
          error &&
          typeof error === 'object' &&
          String((error as { name?: string }).name || '') === 'AbortError';
        if (aborted || isRecoverableNdjsonTransportError(error)) {
          return {
            kind: 'needs_reconcile',
            requestId: resolvedRequestId,
            chatId: requestChatId,
            jobId: resumedJobId,
          };
        }

        return {
          kind: 'failed',
          requestId: resolvedRequestId,
          chatId: requestChatId,
          jobId: resumedJobId,
          failure: normalizePromptFailure({
            error,
            requestId: resolvedRequestId,
            jobId: resumedJobId,
          }),
        };
      }

      return {
        kind: 'resumed_stream',
        requestId: resolvedRequestId,
        chatId: requestChatId,
        jobId: resumedJobId,
      };
    },
    [buildPromptReadRequest, fetchPromptJobSnapshot, onJobMeta, userId]
  );

  const resumePendingRequest = useCallback(
    async (options: ResumePendingRequestOptions): Promise<ResumePendingRequestResult> => {
      const resolvedRequestId = String(options.requestId || '').trim();
      const requestChatId = String(options.chatId || '').trim();
      const requestToken = requestTokenRef.current + 1;
      requestTokenRef.current = requestToken;
      controllerRef.current?.abort();

      const controller = new AbortController();
      controllerRef.current = controller;
      const isChatActive = () => activeChatIdRef.current === requestChatId;
      const isRequestActive = () => requestTokenRef.current === requestToken;
      const setStatusIfActive = (nextStatus: ChatStatus) => {
        setStatus((current) => (isChatActive() && isRequestActive() ? nextStatus : current));
      };
      const setDataStreamIfActive = (nextData: StreamData | null) => {
        setDataStream((current) => (isChatActive() && isRequestActive() ? nextData : current));
      };
      const updateMessagesIfActive = (updater: (prev: ChatMessage[]) => ChatMessage[]) => {
        setMessages((prev) => (isChatActive() && isRequestActive() ? updater(prev) : prev));
      };

      let streamContent = '';
      let resumedJobId = String(options.jobId || '').trim() || undefined;
      let assistantMessageId = String(options.assistantMessageId || '').trim() || null;
      const fallbackStreamId = generateId();
      let requestStoppedByUser = false;

      const resolveAssistantId = (incomingId?: string) => {
        if (incomingId) {
          assistantMessageId = incomingId;
        }
        return assistantMessageId || fallbackStreamId;
      };

      const renderStreamDisplay = () => {
        setDataStreamIfActive({
          messageId: resolveAssistantId(),
          content: unwrapLinkOnlyCodeFences(streamContent),
        });
      };

      const markRequestDone = () => {
        streamContent = '';
        setDataStreamIfActive(null);
        setStatusIfActive('ready');
        if (!controller.signal.aborted) {
          controller.abort();
        }
      };

      const buildFinalAssistantMessage = (
        assistant?: { id?: string; content: string; createdAt?: number },
        resumeOptions?: { forcedStop?: boolean }
      ): ChatMessage | null => {
        if (!assistant && !streamContent) {
          return null;
        }

        const resolvedAssistantId = resolveAssistantId(assistant?.id);
        return {
          id: resolvedAssistantId,
          role: 'assistant',
          content: unwrapLinkOnlyCodeFences(assistant?.content ?? streamContent),
          createdAt: assistant?.createdAt || Date.now(),
          metadata: {
            assistantMessageId: resolvedAssistantId,
            stoppedEarly: resumeOptions?.forcedStop,
          },
        };
      };

      const finalizeAssistantMessage = (
        assistant?: { id?: string; content: string; createdAt?: number },
        resumeOptions?: { forcedStop?: boolean }
      ) => {
        const finalMessage = buildFinalAssistantMessage(assistant, resumeOptions);
        if (!finalMessage) {
          return null;
        }

        updateMessagesIfActive((prev) => dedupeMessagesById([...prev, finalMessage]));
        markRequestDone();
        onFinish?.(finalMessage, { chatId: requestChatId });
        return finalMessage;
      };

      const stopCurrentRequest = () => {
        if (requestStoppedByUser) {
          return;
        }

        requestStoppedByUser = true;
        stopActiveRequestRef.current = null;

        if (streamContent) {
          const finalMessage = finalizeAssistantMessage(
            {
              id: resolveAssistantId(),
              content: streamContent,
              createdAt: Date.now(),
            },
            { forcedStop: true }
          );
          if (finalMessage) {
            return;
          }
        }

        markRequestDone();
      };

      stopActiveRequestRef.current = stopCurrentRequest;
      let consumeNdjsonStream:
        | ((
            ndjsonStream: AsyncGenerator<{ [key: string]: any }>,
            options?: { expectAsyncAcceptance?: boolean }
          ) => Promise<SendPromptResult | void>)
        | null = null;

      try {
        const result = await resumePendingRequestInternal(options, {
          controller,
          isChatActive,
          isRequestActive,
          setStatusIfActive,
          consumeNdjsonStream: async (ndjsonStream) => {
            for await (const obj of ndjsonStream) {
              if (!isChatActive() || !isRequestActive()) {
                if (!controller.signal.aborted) {
                  controller.abort();
                }
                return;
              }

              if (obj?.jobId && typeof obj.jobId === 'string') {
                resumedJobId = obj.jobId;
                onJobMeta?.({
                  requestId: resolvedRequestId,
                  chatId: requestChatId,
                  jobId: resumedJobId,
                  assistantMessageId: obj.assistantMessageId,
                });
              }
              if (obj?.assistantMessageId) {
                resolveAssistantId(obj.assistantMessageId);
              }

              if (obj?.w) {
                const tokens = Array.isArray(obj.w)
                  ? obj.w.map((token: any) => String(token ?? ''))
                  : [String(obj.w ?? '')];
                streamContent = appendStreamTokens(streamContent, tokens);
                renderStreamDisplay();
                continue;
              }

              if (obj?.complete) {
                finalizeAssistantMessage(obj.assistantMessage);
                return;
              }

              if (obj?.error) {
                setStatusIfActive('error');
                setDataStreamIfActive(null);
                throw createPromptFailureError(
                  normalizePromptFailure({
                    error: {
                      name: 'PromptResumeStreamError',
                      message:
                        typeof obj.error === 'string' ? obj.error : 'resume_stream_error',
                      code: typeof obj.code === 'string' ? obj.code : undefined,
                    },
                    requestId: resolvedRequestId,
                    jobId: resumedJobId,
                  })
                );
              }
            }

            if (streamContent) {
              finalizeAssistantMessage();
              return;
            }

            setStatusIfActive('ready');
            setDataStreamIfActive(null);
          },
          onSnapshotCompleted: (snapshot) =>
            finalizeAssistantMessage({
              id: snapshot.assistantMessageId,
              content: snapshot.output ?? '',
              createdAt: snapshot.updatedAt || Date.now(),
            }),
        });

        if (result.kind === 'failed') {
          setStatusIfActive('error');
          setDataStreamIfActive(null);
        }
        return result;
      } finally {
        if (stopActiveRequestRef.current === stopCurrentRequest) {
          stopActiveRequestRef.current = null;
        }
        if (controllerRef.current === controller) {
          controllerRef.current = null;
        }
      }
    },
    [onFinish, onJobMeta, resumePendingRequestInternal]
  );

  const sendPromptRequest = useCallback(
    async ({
      promptPayload,
      userMessage,
      requestId,
      preferAsync: preferAsyncOverride,
    }: SendPromptOptions): Promise<SendPromptResult | void> => {
      if (limitInfo?.limitReached) {
        console.warn('🚫 [CHAT] Usage limit reached, blocking new prompt submission');
        throw new Error('Usage limit reached');
      }

      const resolvedUserId = userId || promptPayload.userId;
      if (!resolvedUserId || resolvedUserId.length < 10) {
        console.error('❌ [CHAT] Cannot send prompt: userId not ready');
        throw new Error('Cannot send prompt: userId not ready');
      }

      const resolvedRequestId = requestId || generateUuid();
      const requestChatId = promptPayload.chatId;
      const requestToken = ++requestTokenRef.current;
      const isChatActive = () => activeChatIdRef.current === requestChatId;
      const isRequestActive = () => requestTokenRef.current === requestToken;
      const requestStartedAt = Date.now();
      let jobId: string | undefined;
      let loggedFirstToken = false;
      void diagLog('chat.request.start', {
        chatId: requestChatId,
        requestId: resolvedRequestId,
        modelId: promptPayload.modelId,
        provider: promptPayload.provider,
        tools: promptPayload.tools,
      });
      const setStatusIfActive = (nextStatus: ChatStatus) => {
        setStatus((current) => (isChatActive() && isRequestActive() ? nextStatus : current));
      };
      const setDataStreamIfActive = (nextData: StreamData | null) => {
        setDataStream((current) => (isChatActive() && isRequestActive() ? nextData : current));
      };
      const updateMessagesIfActive = (updater: (prev: ChatMessage[]) => ChatMessage[]) => {
        setMessages((prev) => (isChatActive() && isRequestActive() ? updater(prev) : prev));
      };

      const STREAM_HAPTIC_MIN_INTERVAL_MS = 200;
      const STREAM_TOKEN_GAP_LOG_MS = 800;
      let lastStreamHapticAt = 0;
      let lastStreamTokenAt = 0;
      let didHapticCompletion = false;
      let didHapticError = false;
      let requestStoppedByUser = false;
      let userStopHadPartialContent = false;
      const hapticStreamTickThrottled = () => {
        const now = Date.now();
        if (now - lastStreamHapticAt < STREAM_HAPTIC_MIN_INTERVAL_MS) return;
        lastStreamHapticAt = now;
        hapticLight();
      };
      const hapticCompletionOnce = () => {
        if (didHapticCompletion) return;
        didHapticCompletion = true;
        hapticHeavy();
      };
      const hapticErrorOnce = () => {
        if (didHapticError) return;
        didHapticError = true;
        hapticError();
      };

      // Request send haptic (after validation succeeds)
      hapticMedium();
      setEntitlementState(null);

      updateMessagesIfActive((prev) => [...prev, userMessage]);
      setStatusIfActive('submitted');
      lastPromptRef.current = userMessage.content;

      const controller = new AbortController();
      controllerRef.current = controller;
      const abortStream = () => {
        if (!controller.signal.aborted) {
          controller.abort();
        }
      };

      const piiCache: Record<string, Record<string, string>> = {};
      const piiCountsByMessageId: Record<string, PiiRedactionCount[]> = {};
      const registerPiiParameters = (assistantId: string, params: Record<string, string>) => {
        piiCache[assistantId] = {
          ...(piiCache[assistantId] || {}),
          ...params,
        };
      };

      const getPiiParametersForAssistant = (assistantId?: string) => {
        if (!assistantId) return undefined;
        return piiCache[assistantId];
      };

      const getPiiCountsForMessage = (messageId?: string) => {
        if (!messageId) return undefined;
        return piiCountsByMessageId[messageId];
      };

      let streamContent = '';
      const fallbackStreamId = generateId();
      let assistantMessageId: string | null = null;
      const resolveAssistantId = (incomingId?: string) => {
        if (incomingId) {
          assistantMessageId = incomingId;
        }
        return assistantMessageId || fallbackStreamId;
      };

      const renderStreamDisplay = () => {
        const liveAssistantId = resolveAssistantId();
        const replacements = getPiiParametersForAssistant(liveAssistantId);
        const { text: displayContent, segments } = hydrateContentWithPii(
          unwrapLinkOnlyCodeFences(streamContent),
          replacements
        );
        const countsForStream =
          getPiiCountsForMessage(liveAssistantId) ??
          (replacements ? summarizePiiPlaceholders(Object.keys(replacements)) : undefined);
        setDataStreamIfActive({
          messageId: liveAssistantId,
          content: displayContent,
          piiSegments: segments.length > 0 ? segments : undefined,
          piiRedactionCounts: countsForStream && countsForStream.length > 0 ? countsForStream : undefined,
        });
      };

      const markRequestDone = () => {
        streamContent = '';
        setDataStreamIfActive(null);
        setStatusIfActive('ready');
        abortStream();
      };

      let geminiMetadata: Record<string, any> | null = null;
      let xaiMetadata: Record<string, any> | null = null;

      const buildFinalAssistantMessage = (
        assistant?: { id?: string; content: string; createdAt?: number },
        options?: { forcedStop?: boolean }
      ): ChatMessage | null => {
        if (!assistant && !streamContent) {
          return null;
        }

        // Request completion haptic (skip if user explicitly stopped)
        if (!options?.forcedStop) {
          hapticCompletionOnce();
        }

        const resolvedAssistantId = resolveAssistantId(assistant?.id);
        const rawContent = unwrapLinkOnlyCodeFences(assistant?.content ?? streamContent);
        const replacements = getPiiParametersForAssistant(resolvedAssistantId);
        const { text: finalContent, segments } = hydrateContentWithPii(rawContent, replacements);
        const piiRedactionCounts =
          getPiiCountsForMessage(resolvedAssistantId) ??
          (replacements ? summarizePiiPlaceholders(Object.keys(replacements)) : undefined);

        const finalMessage: ChatMessage = {
          id: resolvedAssistantId,
          role: 'assistant',
          content: finalContent,
          createdAt: assistant?.createdAt || Date.now(),
          metadata: {
            assistantMessageId: resolvedAssistantId,
            piiParameters: getPiiParametersForAssistant(resolvedAssistantId),
            piiSegments: segments.length > 0 ? segments : undefined,
            piiRedactionCounts: piiRedactionCounts && piiRedactionCounts.length > 0 ? piiRedactionCounts : undefined,
            geminiMetadata: geminiMetadata || undefined,
            xaiMetadata: xaiMetadata || undefined,
            stoppedEarly: options?.forcedStop,
          },
        };

        return finalMessage;
      };

      const finalizeAssistantMessage = (
        assistant?: { id?: string; content: string; createdAt?: number },
        options?: { forcedStop?: boolean }
      ) => {
        const finalMessage = buildFinalAssistantMessage(assistant, options);
        if (!finalMessage) {
          return;
        }

        updateMessagesIfActive((prev) => dedupeMessagesById([...prev, finalMessage]));
        markRequestDone();
        if (onFinish) {
          onFinish(finalMessage, { chatId: requestChatId });
        }
      };

      const handleStreamComplete = (
        assistant?: { id?: string; content: string; createdAt?: number }
      ) => {
        if (!assistant && !streamContent) {
          return;
        }

        finalizeAssistantMessage(assistant);
      };

      const stopCurrentRequest = () => {
        if (requestStoppedByUser) {
          return;
        }

        requestStoppedByUser = true;
        stopActiveRequestRef.current = null;
        userStopHadPartialContent = Boolean(streamContent);

        if (streamContent) {
          const finalMessage = buildFinalAssistantMessage(
            {
              id: resolveAssistantId(),
              content: streamContent,
              createdAt: Date.now(),
            },
            { forcedStop: true }
          );

          if (finalMessage) {
            streamContent = '';
            setMessages((prev) => [...prev, finalMessage]);
            setDataStream(null);
            setStatus('ready');
            if (onFinish) {
              onFinish(finalMessage, { chatId: requestChatId });
            }
          }
        } else {
          streamContent = '';
          setDataStream(null);
          setStatus('ready');
        }

        // Invalidate after finalization so any late stream packets are ignored.
        requestTokenRef.current += 1;
        abortStream();
      };

      stopActiveRequestRef.current = stopCurrentRequest;
      let consumeNdjsonStream:
        | ((
            ndjsonStream: AsyncGenerator<{ [key: string]: any }>,
            options?: { expectAsyncAcceptance?: boolean }
          ) => Promise<SendPromptResult | void>)
        | null = null;

      const finalizePendingRecovery = (
        recoveryJobId?: string
      ): SendPromptResult => {
        streamContent = '';
        setDataStreamIfActive(null);
        setStatusIfActive('ready');
        return {
          mode: 'pending_recovery',
          requestId: resolvedRequestId,
          chatId: requestChatId,
          jobId: recoveryJobId || jobId,
        };
      };

      const attemptInterruptedRecovery = async (): Promise<SendPromptResult | void> => {
        const resumed = await resumePendingRequestInternal(
          {
            requestId: resolvedRequestId,
            chatId: requestChatId,
            jobId,
            assistantMessageId: assistantMessageId || undefined,
            userMessageId: userMessage.id,
            startedAt: requestStartedAt,
          },
          {
            controller,
            isChatActive,
            isRequestActive,
            setStatusIfActive: (nextStatus) =>
              setStatusIfActive(streamContent ? 'streaming' : nextStatus),
            consumeNdjsonStream: async (ndjsonStream) => {
              const result = await consumeNdjsonStream?.(ndjsonStream);
              if (result?.jobId) {
                jobId = result.jobId;
              }
            },
            onSnapshotCompleted: (snapshot) => {
              handleStreamComplete({
                id: snapshot.assistantMessageId,
                content: snapshot.output ?? streamContent,
                createdAt: snapshot.updatedAt || Date.now(),
              });
              return null;
            },
          }
        );

        if (resumed.kind === 'resumed_stream' || resumed.kind === 'completed') {
          if (resumed.jobId) {
            jobId = resumed.jobId;
          }
          return {
            mode: 'stream',
            requestId: resolvedRequestId,
            chatId: requestChatId,
            jobId: resumed.jobId || jobId,
          };
        }

        if (resumed.kind === 'failed') {
          setStatusIfActive('error');
          setDataStreamIfActive(null);
          throw createPromptFailureError(resumed.failure);
        }

        return finalizePendingRecovery(resumed.jobId);
      };

      try {
        const promptUrl = buildTeeEnclaveUrl('/prompt');
        if (!promptUrl) {
          console.error('❌ [CHAT] TEE enclave URL not configured');
          throw new Error('TEE enclave URL not configured');
        }

        onRequestMeta?.({ requestId: resolvedRequestId, chatId: requestChatId });

        const preferAsync =
          typeof preferAsyncOverride === 'boolean' ? preferAsyncOverride : false;
        const expectAsyncAcceptance = preferAsync;

        void diagLog('chat.request.headers', {
          chatId: requestChatId,
          requestId: resolvedRequestId,
          preferAsync,
        });

        await new Promise((resolve) => setTimeout(resolve, 100));
        // If the user pressed Stop during the submit->streaming transition, bail immediately.
        if (!isChatActive() || !isRequestActive() || controller.signal.aborted) {
          void diagLog('chat.request.bail_before_streaming', {
            chatId: requestChatId,
            requestId: resolvedRequestId,
            isChatActive: isChatActive(),
            isRequestActive: isRequestActive(),
            aborted: controller.signal.aborted,
          });
          markRequestDone();
          return;
        }
        setStatusIfActive('streaming');
        void diagLog('chat.request.streaming_start', {
          chatId: requestChatId,
          requestId: resolvedRequestId,
        });

        const resolvedWalletAddress = walletAddress?.trim();
        if (!resolvedWalletAddress) {
          console.error('❌ [CHAT] Cannot send prompt: walletAddress not ready');
          throw new Error('Cannot send prompt: walletAddress not ready');
        }
        if (!signMessage) {
          console.error('❌ [CHAT] Cannot send prompt: signMessage not available');
          throw new Error('Cannot send prompt: signMessage not available');
        }
        const authMessage = buildAuthMessage('prompt');
        const signature = await signMessage(authMessage);

        const headers: Record<string, string> = {
          ...(buildApiHeaders(resolvedWalletAddress, resolvedRequestId) as any),
          ...(buildWalletAuthHeaders(
            resolvedWalletAddress,
            authMessage,
            signature
          ) as Record<string, string>),
        };
        if (preferAsync) {
          headers['Prefer'] = 'respond-async';
        }

        const videoAttachments = userMessage.attachments?.filter((a) => a.type === 'video') || [];
        if (videoAttachments.length > MAX_VIDEO_FILES) {
          console.warn(
            `⚠️ [CHAT] Too many video attachments (${videoAttachments.length}); only the first ${MAX_VIDEO_FILES} will be sent.`
          );
        }

        const { message, modelId, userId: _payloadUserId, chatId: _payloadChatId, ...restPayload } =
          promptPayload;
        const teePayload = {
          userId: resolvedUserId,
          chatId: requestChatId,
          modelId,
          message,
          walletAddress: resolvedWalletAddress,
          authMessage,
          signature,
          ...restPayload,
        };

        let body: any = JSON.stringify(teePayload);
        if (videoAttachments.length > 0) {
          const video = videoAttachments[0];
          if (!video.uri) {
            throw new Error('Video attachment is missing a file URI');
          }
          const form = new FormData();
          form.append('payload', JSON.stringify(teePayload));
          form.append(
            'file',
            {
              uri: video.uri,
              name: video.name || 'video.mp4',
              type: video.mimeType || 'video/mp4',
            } as any
          );
          body = form;
          delete headers['Content-Type'];
        }

        consumeNdjsonStream = async (
          ndjsonStream: AsyncGenerator<{ [key: string]: any }>,
          options?: { expectAsyncAcceptance?: boolean }
        ): Promise<SendPromptResult | void> => {
          for await (const obj of ndjsonStream) {
            if (!isChatActive() || !isRequestActive()) {
              abortStream();
              return;
            }

            if (obj?.jobId && typeof obj.jobId === 'string') {
              jobId = obj.jobId;
              void diagLog('chat.request.job_meta', {
                chatId: requestChatId,
                requestId: resolvedRequestId,
                jobId,
              });
              onJobMeta?.({
                requestId: resolvedRequestId,
                chatId: requestChatId,
                jobId,
                assistantMessageId: obj.assistantMessageId,
              });
            }
            if (obj.assistantMessageId) {
              resolveAssistantId(obj.assistantMessageId);
            }

            if (obj.piiParameters) {
              const targetId = obj.assistantMessageId || assistantMessageId || fallbackStreamId;
              registerPiiParameters(targetId, obj.piiParameters);

              const nextCounts = summarizePiiPlaceholders(Object.keys(obj.piiParameters));
              piiCountsByMessageId[targetId] = nextCounts;

              if (nextCounts.length > 0) {
                updateMessagesIfActive((prev) =>
                  prev.map((msg) =>
                    msg.id === userMessage.id
                      ? {
                          ...msg,
                          metadata: {
                            ...(msg.metadata || {}),
                            piiRedactionCounts: nextCounts,
                          },
                        }
                      : msg
                  )
                );
              }

              if (streamContent) {
                renderStreamDisplay();
              }
            }

            if (obj.geminiMetadata) {
              geminiMetadata = obj.geminiMetadata;
            }

            if (obj.xaiMetadata) {
              xaiMetadata = obj.xaiMetadata;
            }

            if (obj.w) {
              hapticStreamTickThrottled();
              if (!loggedFirstToken) {
                loggedFirstToken = true;
                void diagLog('chat.request.first_token', {
                  chatId: requestChatId,
                  requestId: resolvedRequestId,
                  msSinceStart: Date.now() - requestStartedAt,
                  jobId,
                });
              }
              const tokens = Array.isArray(obj.w)
                ? obj.w.map((t: any) => String(t ?? ''))
                : [String(obj.w ?? '')];
              const now = Date.now();
              if (lastStreamTokenAt) {
                const gapMs = now - lastStreamTokenAt;
                if (gapMs >= STREAM_TOKEN_GAP_LOG_MS) {
                  void diagLog('chat.stream.token_gap', {
                    chatId: requestChatId,
                    requestId: resolvedRequestId,
                    jobId,
                    ms: gapMs,
                    msSinceStart: now - requestStartedAt,
                    tokens: tokens.length,
                    contentLength: streamContent.length,
                  });
                }
              }
              lastStreamTokenAt = now;
              streamContent = appendStreamTokens(streamContent, tokens);
              renderStreamDisplay();
              continue;
            }

            if (obj.complete) {
              handleStreamComplete(obj.assistantMessage);
              void diagLog('chat.request.complete', {
                chatId: requestChatId,
                requestId: resolvedRequestId,
                msSinceStart: Date.now() - requestStartedAt,
                hadTokens: loggedFirstToken,
                jobId,
              });
              return { mode: 'stream' as const, requestId: resolvedRequestId, chatId: requestChatId, jobId };
            }

            if (obj?.accepted === true && options?.expectAsyncAcceptance) {
              if (typeof obj?.jobId === 'string') {
                jobId = obj.jobId;
                onJobMeta?.({
                  requestId: resolvedRequestId,
                  chatId: requestChatId,
                  jobId,
                  assistantMessageId: obj.assistantMessageId,
                });
              }
              void diagLog('chat.request.accepted', {
                chatId: requestChatId,
                requestId: resolvedRequestId,
                jobId: typeof obj?.jobId === 'string' ? obj.jobId : jobId,
              });
              markRequestDone();
              return { mode: 'async' as const, requestId: resolvedRequestId, chatId: requestChatId, jobId };
            }

            if (
              typeof obj.limit_reached !== 'undefined' ||
              typeof obj.limitReached !== 'undefined'
            ) {
              const usageLimit: UsageLimitInfo = {
                limitReached: Boolean(obj.limit_reached ?? obj.limitReached),
                daysUntilReset:
                  obj.daysUntilReset ?? obj.days_until_reset ?? undefined,
                timeUntilReset:
                  obj.timeUntilReset ?? obj.time_until_reset ?? undefined,
                tier: obj.tier ?? undefined,
                usdLeftInPeriod:
                  obj.usdLeftInPeriod ?? obj.usd_left_in_period ?? undefined,
                usdSpentInPeriod:
                  obj.usdSpentInPeriod ?? obj.usd_spent_in_period ?? undefined,
              };
              console.warn('🚫 [CHAT] Usage limit reached:', usageLimit);
              setLimitInfo(usageLimit);
              markRequestDone();
              void diagLog('chat.request.limit_reached', {
                chatId: requestChatId,
                requestId: resolvedRequestId,
                jobId,
              });
              return { mode: 'stream' as const, requestId: resolvedRequestId, chatId: requestChatId, jobId };
            }

            if (obj.error) {
              if (
                (obj.code === 'SUBSCRIPTION_REQUIRED' || obj.subscription_required === true) &&
                isChatActive() &&
                isRequestActive()
              ) {
                setEntitlementState({
                  state: 'subscription_required',
                  code: typeof obj.code === 'string' ? obj.code : undefined,
                  uiState: typeof obj.ui_state === 'string' ? obj.ui_state : undefined,
                  message: 'Subscription required. Please choose a paid plan to continue.',
                });
                markRequestDone();
                return { mode: 'stream' as const, requestId: resolvedRequestId, chatId: requestChatId, jobId };
              }
              console.error('❌ [CHAT] Stream error:', obj.error);
              hapticErrorOnce();
              streamContent = '';
              abortStream();
              setStatusIfActive('error');
              setDataStreamIfActive(null);
              void diagLog('chat.request.error', {
                chatId: requestChatId,
                requestId: resolvedRequestId,
                jobId,
                error: typeof obj.error === 'string' ? obj.error : 'stream_error',
              });
              throw createPromptFailureError(
                normalizePromptFailure({
                  error: {
                    name: 'PromptStreamError',
                    message: typeof obj.error === 'string' ? obj.error : 'stream_error',
                    code: typeof obj.code === 'string' ? obj.code : undefined,
                  },
                  requestId: resolvedRequestId,
                  jobId,
                })
              );
            }
          }

          if (streamContent) {
            handleStreamComplete();
            void diagLog('chat.request.ended_with_content', {
              chatId: requestChatId,
              requestId: resolvedRequestId,
              jobId,
              msSinceStart: Date.now() - requestStartedAt,
            });
            return { mode: 'stream' as const, requestId: resolvedRequestId, chatId: requestChatId, jobId };
          }

          if (jobId && !loggedFirstToken) {
            markRequestDone();
            void diagLog('chat.request.async_mode', {
              chatId: requestChatId,
              requestId: resolvedRequestId,
              jobId,
              msSinceStart: Date.now() - requestStartedAt,
            });
            return { mode: 'async' as const, requestId: resolvedRequestId, chatId: requestChatId, jobId };
          }

          setStatusIfActive('ready');
          return { mode: 'stream' as const, requestId: resolvedRequestId, chatId: requestChatId, jobId };
        };

        return await consumeNdjsonStream(
          streamNdjson(
            promptUrl,
            {
              method: 'POST',
              headers,
              body,
              signal: controller.signal,
            },
            { requestId: resolvedRequestId }
          ),
          { expectAsyncAcceptance }
        );
      } catch (error: any) {
        const ndjsonError = error as Partial<NdjsonHttpError> | undefined;
        const errorCode = typeof ndjsonError?.code === 'string' ? ndjsonError.code : undefined;
        const hasSubscriptionRequiredFlag = ndjsonError?.subscriptionRequired === true;
        const uiState = typeof ndjsonError?.uiState === 'string' ? ndjsonError.uiState : undefined;
        const statusCode =
          typeof ndjsonError?.status === 'number' ? ndjsonError.status : undefined;

        if (
          statusCode === 402 &&
          (errorCode === 'SUBSCRIPTION_REQUIRED' || hasSubscriptionRequiredFlag)
        ) {
          if (isChatActive() && isRequestActive()) {
            setEntitlementState({
              state: 'subscription_required',
              code: errorCode,
              uiState,
              message: 'Subscription required. Please choose a paid plan to continue.',
            });
            markRequestDone();
          }
          return;
        }

        if (statusCode === 503 && errorCode === 'SUBSCRIPTION_CHECK_FAILED') {
          if (isChatActive() && isRequestActive()) {
            setEntitlementState({
              state: 'subscription_check_failed',
              code: errorCode,
              uiState,
              message: 'Subscription check is temporarily unavailable. Please retry in a moment.',
            });
            markRequestDone();
          }
          return;
        }

        if (error.name === 'AbortError') {
          if (requestStoppedByUser) {
            void diagLog('chat.request.stopped', {
              chatId: requestChatId,
              requestId: resolvedRequestId,
              jobId,
              msSinceStart: Date.now() - requestStartedAt,
              hadPartialContent: userStopHadPartialContent,
            });
            return;
          }

          console.log('Request aborted');
          void diagLog('chat.request.aborted', {
            chatId: requestChatId,
            requestId: resolvedRequestId,
            jobId,
            msSinceStart: Date.now() - requestStartedAt,
          });
          return await attemptInterruptedRecovery();
        } else {
          if (isRecoverableNdjsonTransportError(error)) {
            console.warn('⚠️ [CHAT] Recoverable transport interruption while awaiting prompt response');
            void diagLog('chat.request.transport_interrupted', {
              chatId: requestChatId,
              requestId: resolvedRequestId,
              jobId,
              kind: error.kind,
              status: error.status,
              hadData: error.hadData,
              recoverable: error.recoverable,
            });

            return await attemptInterruptedRecovery();
          }

          const promptFailure = normalizePromptFailure({
            error,
            requestId: resolvedRequestId,
            jobId,
          });
          const normalizedError = isPromptFailureError(error)
            ? error
            : createPromptFailureError(promptFailure);

          console.error('Chat error:', error);
          hapticErrorOnce();
          setStatusIfActive('error');
          void diagLog('chat.request.exception', {
            chatId: requestChatId,
            requestId: resolvedRequestId,
            jobId: promptFailure.jobId || jobId,
            errorName: normalizedError.name,
            errorMessage: promptFailure.userMessage,
            rawErrorMessage: promptFailure.rawMessage,
            statusCode: promptFailure.statusCode,
            code: promptFailure.code,
          });
          error = normalizedError;
        }
        setDataStreamIfActive(null);
        throw error;
      } finally {
        if (stopActiveRequestRef.current === stopCurrentRequest) {
          stopActiveRequestRef.current = null;
        }
        controllerRef.current = null;
      }
    },
    [
      limitInfo,
      onFinish,
      onJobMeta,
      onRequestMeta,
      resumePendingRequestInternal,
      signMessage,
      userId,
      walletAddress,
    ]
  );

  const askAi = useCallback(
    async (prompt: string, options: AskAiOptions = {}) => {
      const { attachments = [], webSearch = false } = options;
      const trimmedPrompt = prompt.trim();
      if (!trimmedPrompt && attachments.length === 0) {
        console.warn('⚠️ [CHAT] No prompt or attachments provided');
        return;
      }

      const { promptPayload, userMessage, sanitizedPiiSettings } = buildPromptRequest(
        prompt,
        options
      );

      if (sanitizedPiiSettings.skipAll) {
        console.log('🛡️ [CHAT] User opted out of PII redaction for this request');
      } else {
        console.log(
          '🛡️ [CHAT] Redacting PII entities:',
          sanitizedPiiSettings.entities.length
        );
      }

      console.log('🚀 [CHAT] Starting chat request:', {
        modelId: promptPayload.modelId,
        attachmentsCount: attachments.length,
        webSearch,
        piiRedactionEnabled: !sanitizedPiiSettings.skipAll,
        piiEntityCount: sanitizedPiiSettings.entities.length,
      });

      if (webSearch) {
        console.log('🌐 [CHAT] Web search is ENABLED');
      }

      if (attachments.length > 0) {
        console.log('📎 [CHAT] Processing attachments:', attachments.length);
      }

      await sendPromptRequest({ promptPayload, userMessage });
    },
    [buildPromptRequest, sendPromptRequest]
  );

  const stop = useCallback(() => {
    if (stopActiveRequestRef.current) {
      stopActiveRequestRef.current();
      return;
    }

    // Invalidate any in-flight request immediately to prevent late UI updates.
    requestTokenRef.current += 1;
    controllerRef.current?.abort();
    controllerRef.current = null;
    setStatus('ready');
    setDataStream(null);
  }, []);

  const reload = useCallback(() => {
    if (lastPromptRef.current) {
      askAi(lastPromptRef.current);
    }
  }, [askAi]);

  const loadChat = useCallback((newChatId: string, newMessages: ChatMessage[]) => {
    const dedupedMessages = dedupeMessagesById(newMessages);
    console.log('📂 [CHAT] Loading chat:', newChatId, 'with', dedupedMessages.length, 'messages');
    activeChatIdRef.current = newChatId;
    setChatId(newChatId);
    setMessages(dedupedMessages);
    setStatus('ready');
    setDataStream(null);
  }, []);

  const startNewChat = useCallback(() => {
    console.log('✨ [CHAT] Starting new chat');
    const newId = generateId();
    activeChatIdRef.current = newId;
    setChatId(newId);
    setMessages([]);
    setStatus('ready');
    setDataStream(null);
  }, []);

  return {
    messages,
    status,
    dataStream,
    chatId,
    limitInfo,
    entitlementState,
    askAi,
    buildPromptRequest,
    sendPromptRequest,
    resumePendingRequest,
    stop,
    reload,
    setMessages,
    loadChat,
    startNewChat,
    clearLimitInfo,
    clearEntitlementState,
  };
}
