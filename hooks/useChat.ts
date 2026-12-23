/**
 * Chat Hook
 * Manages chat messages and streaming
 */

import { useState, useRef, useCallback, useEffect } from 'react';
import {
  streamNdjson,
  type NdjsonHttpError,
  type NdjsonStreamMeta,
  isRecoverableNdjsonTransportError,
} from '@/utils/ndjson';
import { buildTeeEnclaveUrl, MAX_VISION_IMAGES } from '@/constants/api';
import {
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
  ensureVisionModel,
  DEFAULT_PDF_MODEL,
  DEFAULT_WEB_SEARCH_MODEL,
} from '@/constants/models';
import {
  buildReasoningConfig,
  getGpt54ReasoningEffort,
  type ReasoningConfig,
} from '@/lib/ai/reasoning';
import { buildAttachmentPlaceholder } from '@/utils/attachmentPlaceholders';
import type { Attachment } from '@/utils/attachments';
import type { PiiSettings } from '@/constants/pii';
import { DEFAULT_PII_SETTINGS } from '@/constants/pii';
import { forInference } from '@/lib/pii/history';
import type { PromptRequest, PromptRequestBase } from '@/lib/pii/types';
import {
  assertInferenceAllowed,
  assertMediaAllowed,
  assertPlaintextInferenceAllowed,
  isVerifiedOnlyBuild,
  LEGACY_CHATS_NEED_MIGRATION,
  resolvePiiLabels,
  verifiedOnlyActivationAllowed,
} from '@/lib/pii/inferencePolicy';
import {
  isSealedOutcomeUnknown,
  isSealedReplayError,
  sealedTeeFetch,
  streamSealedNdjson,
  type TeeRequest,
} from '@/lib/sealedTransport';
import { buildPiiTextConfig } from '@/lib/pii/textEngine';
import { dedupeMessagesById } from '@/utils/chatHydration';
import {
  decryptPromptResultEnvelope,
  PROMPT_RESULT_AAD_PREFIX,
  mergeChatPiiParameters,
  type EncryptedPromptResultEnvelope,
} from '@/lib/chat/encryptedV2';
import { useAccount } from '@/providers/AccountProvider';
import {
  hydrateAnswerWithPii,
  hydrateContentWithPii,
  summarizePiiPlaceholders,
  type PiiSegment,
  type DetectedPiiEntity,
} from '@/utils/piiSegments';
import { hapticError, hapticHeavy, hapticLight, hapticMedium } from '@/utils/haptics';
import { SealedOutcomeUnknownError } from '@/lib/sealed/bytes';
import {
  createPromptFailureError,
  isPromptFailureError,
  normalizePromptFailure,
  PROMPT_NEVER_RAN_MESSAGE,
  type PromptFailureInfo,
} from '@/utils/promptFailure';

export type { PiiSegment, DetectedPiiEntity } from '@/utils/piiSegments';

// A sealed 404 for a request status: the enclave never received the prompt.
class PromptNeverReceivedError extends Error {
  readonly code = 'PROMPT_NEVER_RECEIVED';
  constructor() {
    super(PROMPT_NEVER_RAN_MESSAGE);
    this.name = 'PromptNeverReceivedError';
  }
}

// Verified-only builds: a /prompt reply that ends, even with its final frame, without a completion,
// cancellation, error or async-acceptance event is an unknown outcome. The client checks the
// request status and keeps any text shown as incomplete (docs/SEALED_INFERENCE.md, "Sealed response").
const endedWithoutCompletion = () =>
  new SealedOutcomeUnknownError('The verified reply ended without its completion event.');

// Text shown before a sealed reply broke off is kept on screen as an incomplete, local-only
// message. It is never saved or sent back as context, and a complete answer replaces it.
const isPersistableMessage = (message: ChatMessage) => !message.metadata?.localOnly && !message.metadata?.incomplete;
const withFinalMessage = (messages: ChatMessage[], finalMessage: ChatMessage) =>
  dedupeMessagesById([
    ...messages.filter((message) => message.id !== finalMessage.id || !message.metadata?.incomplete),
    finalMessage,
  ]);

// Verified-only builds stream prompts and job results only through the sealed channel.
function openPromptStream(url: string, request: TeeRequest, meta: NdjsonStreamMeta) {
  if (isVerifiedOnlyBuild()) return streamSealedNdjson(request, meta);
  assertPlaintextInferenceAllowed();
  return streamNdjson(
    url,
    { method: request.method, headers: request.headers, body: request.body, signal: request.signal },
    meta
  );
}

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

  // Context can contain both redaction labels and locally restored display
  // text. Re-mask known values without converting labels back into originals.
  const prior = mergeChatPiiParameters(messages);
  const inverse = Object.fromEntries(
    Object.entries(prior)
      .filter(([key, value]) => value && key !== value)
      .sort((a, b) => b[1].length - a[1].length)
      .map(([key, value]) => [value, key])
  );
  return messages.slice(-5)
    .map((msg) => {
      const role = msg.role === 'user' ? 'User' : 'Assistant';
      return `${role}: ${hydrateContentWithPii(msg.content, inverse).text}`;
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
  /** Text of a sealed stream that failed or was stopped. Shown as incomplete and never saved. */
  incomplete?: boolean;
  localOnly?: boolean;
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
  status: 'queued' | 'running' | 'completed' | 'failed' | 'canceled' | string;
  assistantMessageId?: string;
  output?: string;
  piiParameters?: Record<string, string>;
  encryptedResult?: EncryptedPromptResultEnvelope;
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

type PromptEncryptedResultPayload = {
  assistantMessage?: {
    id?: string;
    content?: string;
    createdAt?: number;
  };
  piiParameters?: Record<string, string>;
};

function decryptPromptCompletionPayload(
  envelope: EncryptedPromptResultEnvelope | undefined,
  key: string | undefined,
  requestId: string,
  jobId: string | undefined,
): PromptEncryptedResultPayload | null {
  if (!envelope) {
    if (key) throw new Error('Encrypted prompt result is missing.');
    return null;
  }
  if (!key || !jobId) throw new Error('Encrypted result key or job identity is missing.');
  const aad = `${PROMPT_RESULT_AAD_PREFIX}|requestId=${requestId}|jobId=${jobId}`;
  const decoded = decryptPromptResultEnvelope<PromptEncryptedResultPayload>(envelope, key, aad);
  if (typeof decoded?.assistantMessage?.content !== 'string') throw new Error('Invalid encrypted prompt result.');
  return decoded;
}

type VerifiedPromptResult = {
  assistantMessage: { id?: string; content: string; createdAt?: number };
  piiParameters?: Record<string, string>;
};

// Verified-only builds take an answer only from the encrypted result under this request's one-time
// result key, bound to its request and job ids. Any plaintext answer in a status, job or stream
// response can come from storage, which whoever holds it can forge. Never throws: no valid
// result is null.
function verifiedPromptResult(
  envelope: EncryptedPromptResultEnvelope | undefined,
  key: string | undefined,
  requestId: string,
  jobId: string | undefined
): VerifiedPromptResult | null {
  if (!envelope || !key || !jobId) return null;
  try {
    return decryptPromptCompletionPayload(envelope, key, requestId, jobId) as VerifiedPromptResult;
  } catch {
    return null;
  }
}

const mergeEncryptedResultIntoSnapshot = (
  snapshot: PromptJobSnapshot,
  key?: string
): PromptJobSnapshot => {
  if (isVerifiedOnlyBuild()) {
    // The answer and its PII parameters come only from the encrypted result: the status's own
    // output (with its preview) and assistantMessage are dropped.
    const {
      output: _plaintext,
      piiParameters: _plaintextPii,
      assistantMessage: _plaintextAnswer,
      ...status
    } = snapshot as PromptJobSnapshot & { assistantMessage?: unknown };
    const verified = verifiedPromptResult(snapshot.encryptedResult, key, snapshot.requestId, snapshot.jobId);
    if (!verified) return status;
    return {
      ...status,
      assistantMessageId: verified.assistantMessage.id || snapshot.assistantMessageId,
      output: verified.assistantMessage.content,
      updatedAt: typeof verified.assistantMessage.createdAt === 'number' ? verified.assistantMessage.createdAt : snapshot.updatedAt,
      piiParameters: verified.piiParameters ?? {},
    };
  }
  if (!snapshot.encryptedResult && !key) return snapshot;
  if (!snapshot.encryptedResult && snapshot.status === 'canceled' && !snapshot.output) return snapshot;
  if (!snapshot.encryptedResult || !key) throw new Error('Encrypted result or recovery key is missing.');
  const decrypted = decryptPromptCompletionPayload(snapshot.encryptedResult, key, snapshot.requestId, snapshot.jobId);
  if (!decrypted?.assistantMessage) throw new Error('Invalid encrypted prompt result.');

  return {
    ...snapshot,
    assistantMessageId:
      decrypted.assistantMessage.id || snapshot.assistantMessageId,
    output: decrypted.assistantMessage.content,
    updatedAt:
      typeof decrypted.assistantMessage.createdAt === 'number'
        ? decrypted.assistantMessage.createdAt
        : snapshot.updatedAt,
    piiParameters: decrypted.piiParameters ?? {},
  };
};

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
  encryptedChatV2Enabled?: boolean;
  onFinish?: (
    message: ChatMessage,
    info: {
      chatId: string;
      requestId?: string;
      submittedUserMessage?: ChatMessage;
      baseMessages?: ChatMessage[];
    }
  ) => void | Promise<void>;
  onRequestMeta?: (meta: { requestId: string; chatId: string }) => void;
  // A sealed prompt's key_id and inner ts, to keep with its pending request: after a restart, a
  // sealed 404 for its status proves "never received" only under that key_id.
  onPromptSealed?: (meta: { requestId: string; keyId?: string; ts: number }) => void;
  onJobMeta?: (meta: {
    requestId: string;
    chatId: string;
    jobId?: string;
    assistantMessageId?: string;
  }) => void;
}

export interface AskAiOptions {
  modelId?: ModelId;
  reasoning?: ReasoningConfig;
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
  | { mode: 'pending_recovery'; requestId: string; chatId: string; jobId?: string }
  // Refused before anything ran: no paid plan, or the plan could not be checked.
  | { mode: 'not_sent'; requestId: string; chatId: string; jobId?: string };

export interface ResumePendingRequestOptions {
  requestId: string;
  chatId: string;
  jobId?: string;
  assistantMessageId?: string;
  userMessageId?: string;
  submittedUserMessage?: ChatMessage;
  startedAt?: number;
  resultEncryptionKey?: string;
  // From the pending request, after a restart: the key_id that sealed the prompt and its inner ts.
  promptKeyId?: string;
  promptTs?: number;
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
      confirmedMissing?: boolean;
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
  buildPromptRequest: (prompt: string, options?: AskAiOptions) => BuildPromptResult;
  sendPromptRequest: (options: SendPromptOptions) => Promise<SendPromptResult | void>;
  resumePendingRequest: (
    options: ResumePendingRequestOptions
  ) => Promise<ResumePendingRequestResult>;
  stop: () => void | Promise<void>;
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
  encryptedChatV2Enabled: encryptedChatV2EnabledOverride,
  onFinish,
  onRequestMeta,
  onJobMeta,
  onPromptSealed,
}: UseChatOptions = {}): UseChatReturn {
  const { user, isEncryptedChatWalletSupported } = useAccount();
  const [chatId, setChatId] = useState<string>(id || generateId());
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [status, setStatus] = useState<ChatStatus>('ready');
  const [dataStream, setDataStream] = useState<StreamData | null>(null);
  const [limitInfo, setLimitInfo] = useState<UsageLimitInfo | null>(null);
  const [entitlementState, setEntitlementState] = useState<PromptEntitlementState | null>(null);
  const controllerRef = useRef<AbortController | null>(null);
  const stopActiveRequestRef = useRef<(() => void | Promise<void>) | null>(null);
  const activePromptRef = useRef<{
    token: number;
    requestId: string;
    chatId: string;
    userId: string;
    jobId?: string;
  } | null>(null);
  const messagesRef = useRef<ChatMessage[]>([]);
  const activeChatIdRef = useRef(chatId);
  const requestTokenRef = useRef(0);
  const identityKey = `${userId || ''}:${walletAddress?.toLowerCase() || ''}`;
  const identityKeyRef = useRef(identityKey);
  // Verified-only builds always use encrypted chat V2, so every sealed prompt sends noSave: true.
  const encryptedChatV2Enabled =
    isVerifiedOnlyBuild() || (encryptedChatV2EnabledOverride ?? (Boolean(user?.encryptedChatV2Enabled) || isNewChat));
  const ensureEncryptedChatWalletSupported = useCallback(() => {
    if (!encryptedChatV2Enabled) {
      return;
    }
    if (!isEncryptedChatWalletSupported) {
      throw new Error('Sign in again to use encrypted chat.');
    }
  }, [encryptedChatV2Enabled, isEncryptedChatWalletSupported]);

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
    messagesRef.current = messages;
  }, [messages]);

  useEffect(() => {
    if (identityKeyRef.current === identityKey) {
      return;
    }

    identityKeyRef.current = identityKey;

    // Invalidate and abort anything still tied to the previous identity.
    requestTokenRef.current += 1;
    controllerRef.current?.abort();
    controllerRef.current = null;
    stopActiveRequestRef.current = null;
    activePromptRef.current = null;

    const nextChatId = generateId();
    activeChatIdRef.current = nextChatId;
    setChatId(nextChatId);
    messagesRef.current = [];
    setMessages([]);
    setStatus('ready');
    setDataStream(null);
    setLimitInfo(null);
    setEntitlementState(null);
  }, [identityKey]);

  const buildPromptRequest = useCallback(
    (prompt: string, options: AskAiOptions = {}): BuildPromptResult => {
      ensureEncryptedChatWalletSupported();
      const {
        modelId = DEFAULT_MODEL,
        reasoning,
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
      assertInferenceAllowed();
      assertMediaAllowed(attachments);
      if (sanitizedPiiSettings.skipAll || !sanitizedPiiSettings.entities.length) {
        throw new Error('Enable redaction and select personal data types before sending.');
      }

      const piiEntities = sanitizedPiiSettings.entities;
      const textConfig = buildPiiTextConfig(true);
      const piiConfig = textConfig ? { text: textConfig } : undefined;
      let effectiveModelId = modelId;

      if (hasImages && !isVisionModel(effectiveModelId)) {
        effectiveModelId = ensureVisionModel(modelId);
      }

      if (hasPdfs && !supportsPdf(effectiveModelId)) {
        effectiveModelId = DEFAULT_PDF_MODEL;
      }

      if (webSearch && !modelSupportsWebSearch(effectiveModelId)) {
        effectiveModelId = DEFAULT_WEB_SEARCH_MODEL;
      }

      const model = getModel(effectiveModelId);
      const resolvedReasoning = buildReasoningConfig(
        effectiveModelId,
        getGpt54ReasoningEffort(modelId, reasoning)
      );

      const imageAttachments = attachments
        .filter((a) => a.type === 'image' && a.dataUrl)
        .map((a) => ({
          url: a.dataUrl as string,
          detail: 'auto' as const,
        }));

      if (imageAttachments.length > MAX_VISION_IMAGES) {
        throw new Error(`Only ${MAX_VISION_IMAGES} images can go with one question. Remove some and try again.`);
      }

      const pdfAttachments = attachments
        .filter((a) => a.type === 'pdf' && a.dataUrl)
        .map((a, i) => ({
          base64: extractPdfBase64(a.dataUrl as string),
          fileName: `document-${i + 1}.pdf`,
        }));

      const csvAttachments = attachments
        .filter((a) => a.type === 'csv' && typeof a.text === 'string')
        .map((a, i) => ({
          fileName: `table-${i + 1}.csv`,
          text: a.text as string,
          rowCount: a.rowCount,
          columnCount: a.columnCount,
          delimiter: a.delimiter,
        }));

      const tools = webSearch && modelSupportsWebSearch(effectiveModelId)
        ? ['web_search']
        : undefined;

      const condensedContext = buildCondensedContext(messages.filter(isPersistableMessage));

      const promptPayload: PromptRequestBase = forInference({
        context: condensedContext,
        message: {
          id: userMessage.id,
          content: requestPrompt,
          role: 'user' as const,
          createdAt: userMessage.createdAt,
        },
        modelId: effectiveModelId,
        reasoning: resolvedReasoning,
        provider: model.provider,
        userId,
        chatId,
        noSave: encryptedChatV2Enabled,
        encryptedChatV2: encryptedChatV2Enabled,
        privacyMode: 'confidential_compute',
        ...(encryptedChatV2Enabled ? { chatPiiParameters: mergeChatPiiParameters(messages) } : {}),
        piiEntities,
        piiConfig,
        tools,
        images: imageAttachments.length > 0 ? imageAttachments : undefined,
        pdfs: pdfAttachments.length > 0 ? pdfAttachments : undefined,
        csvs: csvAttachments.length > 0 ? csvAttachments : undefined,
      });

      return {
        promptPayload,
        userMessage,
        sanitizedPiiSettings,
      };
    },
    [chatId, encryptedChatV2Enabled, ensureEncryptedChatWalletSupported, messages, userId]
  );

  const buildPromptReadRequest = useCallback(
    async (path: string, searchParams?: Record<string, string | undefined>) => {
      assertInferenceAllowed();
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

      const readAuthMessage = buildAuthMessage('prompt');
      const readSignature = await signMessage(readAuthMessage);

      return {
        url: requestUrl.toString(),
        path,
        query: searchParams,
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

  const cancelPromptRequest = useCallback(
    async (snapshot?: { requestId: string; chatId: string; userId: string; jobId?: string } | null) => {
      const activePrompt = snapshot ?? activePromptRef.current;
      if (!activePrompt) {
        return;
      }

      const resolvedWalletAddress = walletAddress?.trim();
      if (!resolvedWalletAddress || !signMessage) {
        return;
      }

      const url = buildTeeEnclaveUrl('/prompt/cancel');
      if (!url) {
        return;
      }

      try {
        assertInferenceAllowed();
        const authMessage = buildAuthMessage('prompt');
        const signature = await signMessage(authMessage);
        const headers = {
          ...buildApiHeaders(resolvedWalletAddress, activePrompt.requestId),
          ...(buildWalletAuthHeaders(
            resolvedWalletAddress,
            authMessage,
            signature
          ) as Record<string, string>),
        };

        const body = JSON.stringify({
          userId: activePrompt.userId,
          chatId: activePrompt.chatId,
          requestId: activePrompt.requestId,
          ...(activePrompt.jobId ? { jobId: activePrompt.jobId } : {}),
          walletAddress: resolvedWalletAddress,
          authMessage,
          message: authMessage,
          signature,
        });
        if (isVerifiedOnlyBuild()) {
          await sealedTeeFetch({ method: 'POST', path: '/prompt/cancel', headers: headers as Record<string, string>, body });
        } else {
          assertPlaintextInferenceAllowed();
          await fetch(url, {
            method: 'POST',
            headers,
            body,
          });
        }
      } catch {
      }
    },
    [signMessage, walletAddress]
  );

  const fetchPromptJobSnapshot = useCallback(
    async (
      path: string,
      searchParams?: Record<string, string | undefined>,
      signal?: AbortSignal,
      notBefore?: number,
      promptKeyId?: string
    ): Promise<PromptJobSnapshot | null> => {
      const { url, headers } = await buildPromptReadRequest(path, searchParams);
      let res: { ok: boolean; status: number; text(): Promise<string>; sameKeyAsPrompt?: boolean };
      if (isVerifiedOnlyBuild()) {
        res = await sealedTeeFetch({ method: 'GET', path, query: searchParams, headers, signal, notBefore, promptKeyId });
      } else {
        assertPlaintextInferenceAllowed();
        res = await fetch(url, {
          method: 'GET',
          headers,
          signal,
        });
      }

      if (res.status === 404) {
        // A sealed 404 for a request status proves the enclave never received the prompt only when
        // it was sealed under the prompt's own key_id: ledgers are per enclave instance. A
        // plaintext 404 never gets here: the sealed channel reports it as an unknown outcome
        // (docs/SEALED_INFERENCE.md, "Sealed request" and "Client modes").
        if (isVerifiedOnlyBuild() && path.startsWith('/prompt/requests/') && res.sameKeyAsPrompt === true) {
          throw new PromptNeverReceivedError();
        }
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
      ndjsonStream: AsyncGenerator<{ [key: string]: any }>,
      expectedJobId: string
    ) => Promise<void>;
    onSnapshotCompleted: (
      snapshot: PromptJobSnapshot,
      options?: { forcedStop?: boolean }
    ) => ChatMessage | null | void | Promise<ChatMessage | null | void>;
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

      const lookupDelayMs = [150, 250, 500, 750, 1000, 1500, 2000, 2500];
      let snapshot: PromptJobSnapshot | null = null;
      // The enclave answers {"status": "received"} for a prompt it received but has not registered
      // as a job yet: still pending, so keep looking, and never call it missing.
      let received = false;

      if (__DEV__) console.info('[Prompt] resume lookup started');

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
                runtime.controller.signal,
                // After a restart the sealed client no longer knows the prompt: its pending record
                // keeps the prompt's ts (or the send time, a floor) and key_id.
                options.promptTs ?? options.startedAt,
                options.promptKeyId
              );
        } catch (error) {
          // Reported at once, without polling: there is nothing to wait for.
          if (error instanceof PromptNeverReceivedError) {
            return {
              kind: 'failed',
              requestId: resolvedRequestId,
              chatId: requestChatId,
              jobId: resumedJobId,
              failure: normalizePromptFailure({ error, requestId: resolvedRequestId, fallbackUserMessage: error.message }),
            };
          }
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

          return {
            kind: 'needs_reconcile',
            requestId: resolvedRequestId,
            chatId: requestChatId,
            jobId: resumedJobId,
          };
        }

        if (snapshot?.status === 'received' && !snapshot.jobId) {
          received = true;
          snapshot = null;
        }

        if (snapshot) {
          if (__DEV__) console.info('[Prompt] resume snapshot loaded');
          break;
        }

        await new Promise((resolve) => setTimeout(resolve, delayMs));
      }

      if (!snapshot) {
        if (__DEV__) console.info('[Prompt] resume snapshot missing');
        return {
          kind: 'needs_reconcile',
          confirmedMissing: !resumedJobId && !received,
          requestId: resolvedRequestId,
          chatId: requestChatId,
          jobId: resumedJobId,
        };
      }

      if (snapshot.userId !== resolvedUserId || snapshot.chatId !== requestChatId ||
          snapshot.requestId !== resolvedRequestId || !snapshot.jobId ||
          (resumedJobId && snapshot.jobId !== resumedJobId)) {
        throw new Error('The pending result does not match this account and request.');
      }

      resumedJobId = snapshot.jobId || resumedJobId;
      onJobMeta?.({
        requestId: resolvedRequestId,
        chatId: requestChatId,
        jobId: snapshot.jobId,
        assistantMessageId: snapshot.assistantMessageId,
      });


      if (snapshot.status === 'failed') {
        if (__DEV__) console.warn('[Prompt] resume snapshot failed');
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
        if (__DEV__) console.info('[Prompt] resume snapshot completed');
        const completedSnapshot = mergeEncryptedResultIntoSnapshot(
          snapshot,
          options.resultEncryptionKey
        );
        // Verified-only builds take the answer only from this request's sealed status, under the
        // assistant message id the request announced, and never from text streamed before an error.
        if (isVerifiedOnlyBuild()) {
          if (options.assistantMessageId && completedSnapshot.assistantMessageId !== options.assistantMessageId) {
            throw new Error('The pending result does not match this account and request.');
          }
          if (!completedSnapshot.output?.trim()) {
            return {
              kind: 'failed',
              requestId: resolvedRequestId,
              chatId: requestChatId,
              jobId: resumedJobId,
              failure: normalizePromptFailure({
                requestId: resolvedRequestId,
                jobId: resumedJobId,
                fallbackUserMessage: 'The answer could not be read back. Send the prompt again.',
              }),
            };
          }
        }
        const completedMessage =
          (await runtime.onSnapshotCompleted(completedSnapshot)) || undefined;
        return {
          kind: 'completed',
          requestId: resolvedRequestId,
          chatId: requestChatId,
          jobId: resumedJobId,
          message: completedMessage || undefined,
        };
      }

      if (snapshot.status === 'canceled') {
        if (__DEV__) console.info('[Prompt] resume snapshot canceled');
        // The server makes no encrypted result for a canceled job: its `output` only counts bytes.
        // Stop already saved what was on screen.
        if (options.resultEncryptionKey && !snapshot.encryptedResult && !isVerifiedOnlyBuild()) {
          runtime.setStatusIfActive('ready');
          return { kind: 'completed', requestId: resolvedRequestId, chatId: requestChatId, jobId: resumedJobId };
        }
        const canceledSnapshot = mergeEncryptedResultIntoSnapshot(snapshot, options.resultEncryptionKey);
        // Verified-only builds: a canceled job has no completed answer to show or store.
        if (isVerifiedOnlyBuild()) {
          return {
            kind: 'failed',
            requestId: resolvedRequestId,
            chatId: requestChatId,
            jobId: resumedJobId,
            failure: normalizePromptFailure({
              requestId: resolvedRequestId,
              jobId: resumedJobId,
              fallbackUserMessage: 'The answer was stopped before it finished.',
            }),
          };
        }
        const canceledMessage =
          (await runtime.onSnapshotCompleted(canceledSnapshot, { forcedStop: true })) || undefined;
        return {
          kind: 'completed',
          requestId: resolvedRequestId,
          chatId: requestChatId,
          jobId: resumedJobId,
          message: canceledMessage || undefined,
        };
      }

      let readRequest: Awaited<ReturnType<typeof buildPromptReadRequest>>;
      try {
        readRequest = await buildPromptReadRequest(
          `/prompt/jobs/${encodeURIComponent(snapshot.jobId)}/stream`,
          { userId: resolvedUserId }
        );
      } catch {
        if (__DEV__) console.info('[Prompt] resume stream auth unavailable');
        return {
          kind: 'needs_reconcile',
          requestId: resolvedRequestId,
          chatId: requestChatId,
          jobId: resumedJobId,
        };
      }

      runtime.setStatusIfActive('streaming');
      if (__DEV__) console.info('[Prompt] resume stream started');

      try {
        await runtime.consumeNdjsonStream(
          openPromptStream(
            readRequest.url,
            {
              method: 'GET',
              path: readRequest.path,
              query: readRequest.query,
              headers: readRequest.headers,
              signal: runtime.controller.signal,
            },
            { requestId: resolvedRequestId }
          ),
          snapshot.jobId
        );
      } catch (error) {
        const aborted =
          error &&
          typeof error === 'object' &&
          String((error as { name?: string }).name || '') === 'AbortError';
        // A replayed sealed read has an unknown outcome: check the status again later. A dropped
        // connection says nothing about the job, and reading its stream again is always safe.
        if (aborted || (error as { name?: string } | null)?.name === 'NdjsonTransportError' ||
            isSealedReplayError(error) || isSealedOutcomeUnknown(error)) {
          if (__DEV__) console.info('[Prompt] resume stream needs reconcile');
          return {
            kind: 'needs_reconcile',
            requestId: resolvedRequestId,
            chatId: requestChatId,
            jobId: resumedJobId,
          };
        }

        if (__DEV__) console.warn('[Prompt] resume stream failed');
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

      if (__DEV__) console.info('[Prompt] resume stream completed');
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
      if (userId) {
        activePromptRef.current = {
          token: requestToken,
          requestId: resolvedRequestId,
          chatId: requestChatId,
          userId,
          ...(options.jobId ? { jobId: options.jobId } : {}),
        };
      }
      const isChatActive = () => activeChatIdRef.current === requestChatId;
      const isRequestActive = () => requestTokenRef.current === requestToken;
      const setStatusIfActive = (nextStatus: ChatStatus) => {
        setStatus((current) => (isChatActive() && isRequestActive() ? nextStatus : current));
      };
      const setDataStreamIfActive = (nextData: StreamData | null) => {
        setDataStream((current) => (isChatActive() && isRequestActive() ? nextData : current));
      };
      const updateMessagesIfActive = (updater: (prev: ChatMessage[]) => ChatMessage[]) => {
        setMessages((prev) => {
          if (!isChatActive() || !isRequestActive()) {
            return prev;
          }
          const next = updater(prev);
          messagesRef.current = next;
          return next;
        });
      };

      let streamContent = '';
      let resumedJobId = String(options.jobId || '').trim() || undefined;
      let assistantMessageId = String(options.assistantMessageId || '').trim() || null;
      const fallbackStreamId = generateId();
      let requestStoppedByUser = false;
      const baseMessagesForSnapshot = messagesRef.current;
      const submittedUserMessage =
        options.submittedUserMessage ||
        (options.userMessageId
          ? baseMessagesForSnapshot.find((message) => message.id === options.userMessageId)
          : undefined);

      const resolveAssistantId = (incomingId?: string) => {
        if (incomingId) {
          assistantMessageId = incomingId;
        }
        return assistantMessageId || fallbackStreamId;
      };

      let renderTimer: ReturnType<typeof setTimeout> | null = null;
      let lastRenderAt = 0;
      const clearRenderTimer = () => {
        if (renderTimer !== null) {
          clearTimeout(renderTimer);
          renderTimer = null;
        }
      };
      const flushStreamDisplay = () => {
        clearRenderTimer();
        lastRenderAt = Date.now();
        setDataStreamIfActive({
          messageId: resolveAssistantId(),
          content: unwrapLinkOnlyCodeFences(streamContent),
        });
      };
      const renderStreamDisplay = () => {
        const elapsed = Date.now() - lastRenderAt;
        if (lastRenderAt === 0 || elapsed >= 32) {
          flushStreamDisplay();
          return;
        }
        if (renderTimer === null) {
          renderTimer = setTimeout(() => {
            renderTimer = null;
            if (isChatActive() && isRequestActive() && !controller.signal.aborted && streamContent) {
              lastRenderAt = Date.now();
              setDataStreamIfActive({
                messageId: resolveAssistantId(),
                content: unwrapLinkOnlyCodeFences(streamContent),
              });
            }
          }, Math.max(0, 32 - elapsed));
        }
      };

      const markRequestDone = () => {
        clearRenderTimer();
        streamContent = '';
        setDataStreamIfActive(null);
        setStatusIfActive('ready');
        if (activePromptRef.current?.token === requestToken) {
          activePromptRef.current = null;
        }
        if (!controller.signal.aborted) {
          controller.abort();
        }
      };

      const buildFinalAssistantMessage = (
        assistant?: { id?: string; content: string; createdAt?: number },
        resumeOptions?: {
          forcedStop?: boolean;
          piiParameters?: Record<string, string>;
        }
      ): ChatMessage | null => {
        if (!assistant && !streamContent) {
          return null;
        }

        const resolvedAssistantId = resolveAssistantId(assistant?.id);
        const rawContent = unwrapLinkOnlyCodeFences(assistant?.content ?? streamContent);
        const replacements = resolvePiiLabels(
          resumeOptions?.piiParameters,
          mergeChatPiiParameters(baseMessagesForSnapshot)
        );
        const { text: finalContent, segments } = replacements
          ? hydrateAnswerWithPii(rawContent, replacements)
          : { text: rawContent, segments: [] as PiiSegment[] };
        const piiRedactionCounts =
          replacements && Object.keys(replacements).length > 0
            ? summarizePiiPlaceholders(Object.keys(replacements))
            : undefined;
        return {
          id: resolvedAssistantId,
          role: 'assistant',
          content: finalContent,
          createdAt: assistant?.createdAt || Date.now(),
          metadata: {
            assistantMessageId: resolvedAssistantId,
            piiParameters: replacements,
            piiSegments: segments.length > 0 ? segments : undefined,
            piiRedactionCounts:
              piiRedactionCounts && piiRedactionCounts.length > 0
                ? piiRedactionCounts
                : undefined,
            stoppedEarly: resumeOptions?.forcedStop,
          },
        };
      };

      const finalizeAssistantMessage = async (
        assistant?: { id?: string; content: string; createdAt?: number },
        resumeOptions?: {
          forcedStop?: boolean;
          piiParameters?: Record<string, string>;
        }
      ) => {
        const finalMessage = buildFinalAssistantMessage(assistant, resumeOptions);
        if (!finalMessage) {
          return null;
        }

        updateMessagesIfActive((prev) => withFinalMessage(prev, finalMessage));
        markRequestDone();
        await onFinish?.(finalMessage, {
          chatId: requestChatId,
          requestId: resolvedRequestId,
          submittedUserMessage,
          baseMessages: baseMessagesForSnapshot.filter(isPersistableMessage),
        });
        return finalMessage;
      };

      const markStreamIncomplete = (stoppedEarly = false) => {
        const partial = streamContent ? buildFinalAssistantMessage(undefined, { forcedStop: true }) : null;
        streamContent = '';
        if (partial) {
          const incomplete = { ...partial, metadata: { ...partial.metadata, stoppedEarly, incomplete: true, localOnly: true } };
          updateMessagesIfActive((prev) => dedupeMessagesById([...prev, incomplete]));
        }
      };

      const stopCurrentRequest = async () => {
        if (requestStoppedByUser) {
          return;
        }

        clearRenderTimer();
        requestStoppedByUser = true;
        stopActiveRequestRef.current = null;
        if (activePromptRef.current?.token === requestToken) {
          activePromptRef.current = null;
        }

        // Verified-only builds store completed answers only (docs/SEALED_INFERENCE.md, "Client modes").
        if (isVerifiedOnlyBuild()) markStreamIncomplete(true);
        if (streamContent) {
          const finalMessage = await finalizeAssistantMessage(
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

      try {
        const result = await resumePendingRequestInternal(options, {
          controller,
          isChatActive,
          isRequestActive,
          setStatusIfActive,
          consumeNdjsonStream: async (ndjsonStream, expectedJobId) => {
            resumedJobId = expectedJobId;
            for await (const obj of ndjsonStream) {
              if (!isChatActive() || !isRequestActive()) {
                if (!controller.signal.aborted) {
                  controller.abort();
                }
                // Left before the answer was complete, so nothing is saved: the request stays pending.
                throw Object.assign(new Error('The chat was left.'), { name: 'AbortError' });
              }

              if (obj?.jobId && typeof obj.jobId === 'string') {
                if (obj.jobId !== expectedJobId) throw new Error('Unexpected job on resumed stream.');
                if (activePromptRef.current?.token === requestToken) {
                  activePromptRef.current = {
                    token: requestToken,
                    requestId: resolvedRequestId,
                    chatId: requestChatId,
                    userId: userId || '',
                    jobId: resumedJobId,
                  };
                }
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
                if (isVerifiedOnlyBuild()) {
                  // A completion without this request's encrypted result proves nothing: its
                  // plaintext is ignored and the outcome stays unknown.
                  const verified = verifiedPromptResult(obj.encryptedResult, options.resultEncryptionKey, resolvedRequestId, resumedJobId);
                  if (!verified) throw endedWithoutCompletion();
                  await finalizeAssistantMessage(verified.assistantMessage, { piiParameters: verified.piiParameters });
                  return;
                }
                const decrypted = decryptPromptCompletionPayload(
                  obj.encryptedResult,
                  options.resultEncryptionKey, resolvedRequestId, resumedJobId
                );
                await finalizeAssistantMessage(
                  decrypted?.assistantMessage || obj.assistantMessage,
                  { piiParameters: decrypted?.piiParameters }
                );
                return;
              }

              if (obj?.canceled) {
                if (isVerifiedOnlyBuild()) {
                  // Not a completed answer, so the text streamed so far is shown and never stored.
                  markStreamIncomplete(true);
                  markRequestDone();
                  return;
                }
                const decrypted = decryptPromptCompletionPayload(
                  obj.encryptedResult,
                  obj.encryptedResult || obj.assistantMessage ? options.resultEncryptionKey : undefined, resolvedRequestId, resumedJobId
                );
                const finalMessage = await finalizeAssistantMessage(
                  decrypted?.assistantMessage || obj.assistantMessage,
                  {
                    forcedStop: true,
                    piiParameters: decrypted?.piiParameters,
                  }
                );
                if (!finalMessage) {
                  markRequestDone();
                }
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

            if (isVerifiedOnlyBuild()) throw endedWithoutCompletion();

            if (streamContent) {
              await finalizeAssistantMessage();
              return;
            }

            setStatusIfActive('ready');
            setDataStreamIfActive(null);
          },
          onSnapshotCompleted: (snapshot, options) =>
            finalizeAssistantMessage(
              {
                id: snapshot.assistantMessageId,
                content: snapshot.output ?? '',
                createdAt: snapshot.updatedAt || Date.now(),
              },
              {
                ...options,
                piiParameters: snapshot.piiParameters,
              }
            ),
        });

        // Verified-only builds: text from a job stream that broke off without a result stays on
        // screen as an incomplete, local-only message.
        if ((result.kind === 'failed' || result.kind === 'needs_reconcile') && isVerifiedOnlyBuild() && streamContent) {
          markStreamIncomplete();
          setDataStreamIfActive(null);
        }
        if (result.kind === 'failed') {
          setStatusIfActive('error');
          setDataStreamIfActive(null);
        }
        return result;
      } catch (error) {
        // Never leave the chat "submitted": that blocks the composer.
        setStatusIfActive('error');
        setDataStreamIfActive(null);
        throw error;
      } finally {
        if (stopActiveRequestRef.current === stopCurrentRequest) {
          stopActiveRequestRef.current = null;
        }
        if (activePromptRef.current?.token === requestToken) {
          activePromptRef.current = null;
        }
        if (controllerRef.current === controller) {
          controllerRef.current = null;
        }
      }
    },
    [onFinish, onJobMeta, resumePendingRequestInternal, userId]
  );

  const sendPromptRequest = useCallback(
    async ({
      promptPayload,
      userMessage,
      requestId,
      preferAsync: preferAsyncOverride,
    }: SendPromptOptions): Promise<SendPromptResult | void> => {
      assertInferenceAllowed(promptPayload);
      assertMediaAllowed(userMessage.attachments ?? []);
      // Verified-only builds activate encrypted chat V2 (with chat history) before the first prompt.
      if (isVerifiedOnlyBuild() && !user?.encryptedChatV2Enabled) {
        throw new Error(verifiedOnlyActivationAllowed(user)
          ? 'Encrypted chat is still being enabled for this account. Try again in a moment.'
          : LEGACY_CHATS_NEED_MIGRATION);
      }
      const approved = promptPayload.encryptedChatV2
        ? /^[a-f0-9]{64}$/.test(promptPayload.previewDigest ?? '') && !!promptPayload.previewReceipt
        : promptPayload.piiDraftId && promptPayload.piiApprovalToken;
      if (!approved) throw new Error('Review and approve the preview before sending.');
      // Verified-only builds take an answer only from the encrypted result, so every prompt, async
      // or streamed, carries the one-time key it is encrypted under.
      if (isVerifiedOnlyBuild() && typeof promptPayload.resultEncryption?.key !== 'string') {
        throw new Error('Verified-only prompts must request an encrypted result.');
      }
      if (limitInfo?.limitReached) {
        throw new Error('Usage limit reached');
      }

      const resolvedUserId = userId || promptPayload.userId;
      if (!resolvedUserId || resolvedUserId.length < 10) {
        throw new Error('Cannot send prompt: userId not ready');
      }

      const resolvedRequestId = requestId || generateUuid();
      const requestChatId = promptPayload.chatId;
      const requestToken = ++requestTokenRef.current;
      const isChatActive = () => activeChatIdRef.current === requestChatId;
      const isRequestActive = () => requestTokenRef.current === requestToken;
      const requestStartedAt = Date.now();
      let jobId: string | undefined;
      const resultEncryptionKey =
        typeof promptPayload.resultEncryption?.key === 'string'
          ? promptPayload.resultEncryption.key
          : undefined;
      const baseMessagesForSnapshot = messagesRef.current;
      activePromptRef.current = {
        token: requestToken,
        requestId: resolvedRequestId,
        chatId: requestChatId,
        userId: resolvedUserId,
      };
      if (__DEV__) console.info('[Prompt] request started');
      let loggedFirstToken = false;
      const setStatusIfActive = (nextStatus: ChatStatus) => {
        setStatus((current) => (isChatActive() && isRequestActive() ? nextStatus : current));
      };
      const setDataStreamIfActive = (nextData: StreamData | null) => {
        setDataStream((current) => (isChatActive() && isRequestActive() ? nextData : current));
      };
      const updateMessagesIfActive = (updater: (prev: ChatMessage[]) => ChatMessage[]) => {
        setMessages((prev) => {
          if (!isChatActive() || !isRequestActive()) {
            return prev;
          }
          const next = updater(prev);
          messagesRef.current = next;
          return next;
        });
      };

      const STREAM_HAPTIC_MIN_INTERVAL_MS = 200;
      const STREAM_TOKEN_GAP_LOG_MS = 800;
      let lastStreamHapticAt = 0;
      let lastStreamTokenAt = 0;
      let didHapticCompletion = false;
      let didHapticError = false;
      let requestStoppedByUser = false;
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

      updateMessagesIfActive((prev) => dedupeMessagesById([...prev, userMessage]));
      setStatusIfActive('submitted');

      const controller = new AbortController();
      controllerRef.current = controller;
      const abortStream = () => {
        if (!controller.signal.aborted) {
          controller.abort();
        }
      };

      const priorPii = mergeChatPiiParameters(baseMessagesForSnapshot);
      const piiCache: Record<string, Record<string, string>> = {};
      const piiCountsByMessageId: Record<string, PiiRedactionCount[]> = {};
      const registerPiiParameters = (assistantId: string, params: Record<string, string>) => {
        piiCache[assistantId] = {
          ...(piiCache[assistantId] || {}),
          ...resolvePiiLabels(params, priorPii),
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

      let renderTimer: ReturnType<typeof setTimeout> | null = null;
      let lastRenderAt = 0;
      const clearRenderTimer = () => {
        if (renderTimer !== null) {
          clearTimeout(renderTimer);
          renderTimer = null;
        }
      };
      const flushStreamDisplay = () => {
        clearRenderTimer();
        lastRenderAt = Date.now();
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
      const renderStreamDisplay = () => {
        const elapsed = Date.now() - lastRenderAt;
        if (lastRenderAt === 0 || elapsed >= 32) {
          flushStreamDisplay();
          return;
        }
        if (renderTimer === null) {
          renderTimer = setTimeout(() => {
            renderTimer = null;
            if (isChatActive() && isRequestActive() && !controller.signal.aborted && streamContent) {
              flushStreamDisplay();
            }
          }, Math.max(0, 32 - elapsed));
        }
      };

      const markRequestDone = () => {
        clearRenderTimer();
        streamContent = '';
        setDataStreamIfActive(null);
        setStatusIfActive('ready');
        if (activePromptRef.current?.token === requestToken) {
          activePromptRef.current = null;
        }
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
        const { text: finalContent, segments } = hydrateAnswerWithPii(rawContent, replacements);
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

      const finalizeAssistantMessage = async (
        assistant?: { id?: string; content: string; createdAt?: number },
        options?: { forcedStop?: boolean }
      ) => {
        const finalMessage = buildFinalAssistantMessage(assistant, options);
        if (!finalMessage) {
          return null;
        }

        updateMessagesIfActive((prev) => withFinalMessage(prev, finalMessage));
        markRequestDone();
        if (__DEV__) console.info('[Prompt] assistant completed');
        await onFinish?.(finalMessage, {
          chatId: requestChatId,
          requestId: resolvedRequestId,
          submittedUserMessage: userMessage,
          baseMessages: baseMessagesForSnapshot.filter(isPersistableMessage),
        });
        if (__DEV__) console.info('[Prompt] finish handlers completed');
        return finalMessage;
      };

      const handleStreamComplete = async (
        assistant?: { id?: string; content: string; createdAt?: number }
      ) => {
        if (!assistant && !streamContent) {
          return;
        }

        await finalizeAssistantMessage(assistant);
      };

      const markStreamIncomplete = (stoppedEarly = false) => {
        const partial = streamContent ? buildFinalAssistantMessage(undefined, { forcedStop: true }) : null;
        streamContent = '';
        if (partial) {
          const incomplete = { ...partial, metadata: { ...partial.metadata, stoppedEarly, incomplete: true, localOnly: true } };
          updateMessagesIfActive((prev) => dedupeMessagesById([...prev, incomplete]));
        }
      };

      const stopCurrentRequest = async () => {
        if (requestStoppedByUser) {
          return;
        }

        clearRenderTimer();
        requestStoppedByUser = true;
        stopActiveRequestRef.current = null;
        if (activePromptRef.current?.token === requestToken) {
          activePromptRef.current = null;
        }
        // Stop the stream before anything else: late packets are ignored and the connection is
        // closed while the partial answer is saved.
        requestTokenRef.current += 1;
        abortStream();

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
            // Verified-only builds store completed answers only (docs/SEALED_INFERENCE.md, "Client modes").
            if (isVerifiedOnlyBuild()) finalMessage.metadata = { ...finalMessage.metadata, incomplete: true, localOnly: true };
            streamContent = '';
            setMessages((prev) => {
              const next = withFinalMessage(prev, finalMessage);
              messagesRef.current = next;
              return next;
            });
            setDataStream(null);
            setStatus('ready');
            if (!isPersistableMessage(finalMessage)) return;
            await onFinish?.(finalMessage, {
              chatId: requestChatId,
              requestId: resolvedRequestId,
              submittedUserMessage: userMessage,
              baseMessages: baseMessagesForSnapshot.filter(isPersistableMessage),
            });
          }
        } else {
          streamContent = '';
          setDataStream(null);
          setStatus('ready');
        }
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
            submittedUserMessage: userMessage,
            startedAt: requestStartedAt,
            resultEncryptionKey,
          },
          {
            controller,
            isChatActive,
            isRequestActive,
            setStatusIfActive: (nextStatus) =>
              setStatusIfActive(streamContent ? 'streaming' : nextStatus),
            consumeNdjsonStream: async (ndjsonStream, expectedJobId) => {
              jobId = expectedJobId;
              const result = await consumeNdjsonStream?.(ndjsonStream);
              if (result?.jobId) {
                jobId = result.jobId;
              }
            },
            onSnapshotCompleted: async (snapshot) => {
              if (snapshot.piiParameters) {
                registerPiiParameters(
                  snapshot.assistantMessageId || assistantMessageId || fallbackStreamId,
                  snapshot.piiParameters
                );
              }
              await handleStreamComplete({
                id: snapshot.assistantMessageId,
                // Verified-only builds never complete a message from text streamed before an error.
                content: isVerifiedOnlyBuild() ? snapshot.output ?? '' : snapshot.output ?? streamContent,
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

      // Verified-only builds: once the sealed POST /prompt has left, any failure leaves the outcome
      // unknown (docs/SEALED_INFERENCE.md). Check the request status first. The job stream replays
      // its output from the start, so resume from empty; if no result turns up, keep the text
      // already shown as an incomplete, local-only message.
      const recoverUnknownOutcome = async (): Promise<SendPromptResult | void> => {
        const shown = streamContent;
        streamContent = '';
        const keepShown = () => {
          streamContent = streamContent || shown;
          markStreamIncomplete();
        };
        try {
          const result = await attemptInterruptedRecovery();
          if (result?.mode === 'pending_recovery') keepShown();
          return result;
        } catch (recoveryError) {
          keepShown();
          throw recoveryError;
        }
      };

      try {
        const promptUrl = buildTeeEnclaveUrl('/prompt');
        if (!promptUrl) {
          throw new Error('TEE enclave URL not configured');
        }

        onRequestMeta?.({ requestId: resolvedRequestId, chatId: requestChatId });

        const preferAsync =
          typeof preferAsyncOverride === 'boolean' ? preferAsyncOverride : false;
        const expectAsyncAcceptance = preferAsync;


        await new Promise((resolve) => setTimeout(resolve, 100));
        // If the user pressed Stop during the submit->streaming transition, bail immediately.
        if (!isChatActive() || !isRequestActive() || controller.signal.aborted) {
          markRequestDone();
          return;
        }
        setStatusIfActive('streaming');

        const resolvedWalletAddress = walletAddress?.trim();
        if (!resolvedWalletAddress) {
          throw new Error('Cannot send prompt: walletAddress not ready');
        }
        if (!signMessage) {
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
        if (__DEV__) console.info('[Prompt] request signed; sending');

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
              if (jobId && obj.jobId !== jobId) throw new Error('Stream job identity changed.');
              const previousJobId = jobId;
              jobId = obj.jobId;
              if (previousJobId !== jobId) {
                if (__DEV__) console.info('[Prompt] job accepted');
              }
              if (activePromptRef.current?.token === requestToken) {
                activePromptRef.current = {
                  token: requestToken,
                  requestId: resolvedRequestId,
                  chatId: requestChatId,
                  userId: resolvedUserId,
                  jobId,
                };
              }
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
              }
              const tokens = Array.isArray(obj.w)
                ? obj.w.map((t: any) => String(t ?? ''))
                : [String(obj.w ?? '')];
              const now = Date.now();
              if (lastStreamTokenAt) {
                const gapMs = now - lastStreamTokenAt;
                if (gapMs >= STREAM_TOKEN_GAP_LOG_MS) {
                }
              }
              lastStreamTokenAt = now;
              streamContent = appendStreamTokens(streamContent, tokens);
              renderStreamDisplay();
              continue;
            }

            if (obj.complete) {
              if (isVerifiedOnlyBuild()) {
                // A completion without this request's encrypted result proves nothing: its
                // plaintext is ignored and the outcome stays unknown.
                const verified = verifiedPromptResult(obj.encryptedResult, resultEncryptionKey, resolvedRequestId, jobId);
                if (!verified) throw endedWithoutCompletion();
                if (verified.piiParameters) {
                  registerPiiParameters(verified.assistantMessage.id || assistantMessageId || fallbackStreamId, verified.piiParameters);
                }
                await handleStreamComplete(verified.assistantMessage);
                return { mode: 'stream' as const, requestId: resolvedRequestId, chatId: requestChatId, jobId };
              }
              const decrypted = decryptPromptCompletionPayload(
                obj.encryptedResult,
                resultEncryptionKey, resolvedRequestId, jobId
              );
              if (decrypted?.piiParameters) {
                const targetId =
                  decrypted.assistantMessage?.id ||
                  obj.assistantMessage?.id ||
                  assistantMessageId ||
                  fallbackStreamId;
                registerPiiParameters(targetId, decrypted.piiParameters);
              }
              await handleStreamComplete(decrypted?.assistantMessage || obj.assistantMessage);
              return { mode: 'stream' as const, requestId: resolvedRequestId, chatId: requestChatId, jobId };
            }

            if (obj.canceled) {
              if (isVerifiedOnlyBuild()) {
                // Not a completed answer, so the text streamed so far is shown and never stored.
                markStreamIncomplete(true);
                markRequestDone();
                return { mode: 'stream' as const, requestId: resolvedRequestId, chatId: requestChatId, jobId };
              }
              const decrypted = decryptPromptCompletionPayload(
                obj.encryptedResult,
                obj.encryptedResult || obj.assistantMessage ? resultEncryptionKey : undefined, resolvedRequestId, jobId
              );
              if (decrypted?.piiParameters) {
                const targetId =
                  decrypted.assistantMessage?.id ||
                  obj.assistantMessage?.id ||
                  assistantMessageId ||
                  fallbackStreamId;
                registerPiiParameters(targetId, decrypted.piiParameters);
              }
              const finalMessage = await finalizeAssistantMessage(
                decrypted?.assistantMessage || obj.assistantMessage,
                {
                  forcedStop: true,
                }
              );
              if (!finalMessage) {
                markRequestDone();
              }
              return {
                mode: 'stream' as const,
                requestId: resolvedRequestId,
                chatId: requestChatId,
                jobId,
              };
            }

            // Verified-only builds: an authenticated async acceptance ends the stream even when the
            // request asked to stream, such as the enclave's duplicate acceptance (an earlier job)
            // for a request id it already received.
            if (obj?.accepted === true && (options?.expectAsyncAcceptance || isVerifiedOnlyBuild())) {
              if (typeof obj?.jobId === 'string') {
                jobId = obj.jobId;
                onJobMeta?.({
                  requestId: resolvedRequestId,
                  chatId: requestChatId,
                  jobId,
                  assistantMessageId: obj.assistantMessageId,
                });
              }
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
              setLimitInfo(usageLimit);
              markRequestDone();
              // The backend sends this line only instead of an answer, never after one began.
              return { mode: 'not_sent' as const, requestId: resolvedRequestId, chatId: requestChatId, jobId };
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
                return { mode: 'not_sent' as const, requestId: resolvedRequestId, chatId: requestChatId, jobId };
              }
              hapticErrorOnce();
              streamContent = '';
              abortStream();
              setStatusIfActive('error');
              setDataStreamIfActive(null);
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

          if (isVerifiedOnlyBuild()) throw endedWithoutCompletion();

          if (streamContent) {
            await handleStreamComplete();
            return { mode: 'stream' as const, requestId: resolvedRequestId, chatId: requestChatId, jobId };
          }

          if (jobId && !loggedFirstToken) {
            markRequestDone();
            return { mode: 'async' as const, requestId: resolvedRequestId, chatId: requestChatId, jobId };
          }

          setStatusIfActive('ready');
          return { mode: 'stream' as const, requestId: resolvedRequestId, chatId: requestChatId, jobId };
        };

        return await consumeNdjsonStream(
          openPromptStream(
            promptUrl,
            {
              method: 'POST',
              path: '/prompt',
              headers,
              body: JSON.stringify(teePayload),
              signal: controller.signal,
              onPromptSealed: (entry) => onPromptSealed?.({ requestId: resolvedRequestId, ...entry }),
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
          return { mode: 'not_sent' as const, requestId: resolvedRequestId, chatId: requestChatId };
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
          return { mode: 'not_sent' as const, requestId: resolvedRequestId, chatId: requestChatId };
        }

        if (error.name === 'AbortError') {
          if (requestStoppedByUser) {
            return;
          }

          return await attemptInterruptedRecovery();
        } else {
          if (isRecoverableNdjsonTransportError(error)) {

            return await attemptInterruptedRecovery();
          }
          // An authenticated SEALED_REPLAY, or any other failure after the sealed request left: the
          // enclave may have run it, so check the request status instead of reporting a failure.
          if (isSealedReplayError(error) || isSealedOutcomeUnknown(error)) {
            return await recoverUnknownOutcome();
          }

          // A sealed 409 REQUEST_ABANDONED (authenticated: a plaintext one arrives as an unknown
          // outcome above): the enclave tombstoned this request id, so the prompt never ran.
          const abandoned = (error as { name?: string; status?: number; code?: string })?.name === 'NdjsonHttpError' &&
            (error as { status?: number }).status === 409 && (error as { code?: string }).code === 'REQUEST_ABANDONED';
          const promptFailure = normalizePromptFailure({
            error,
            requestId: resolvedRequestId,
            jobId,
            ...(abandoned ? { fallbackUserMessage: PROMPT_NEVER_RAN_MESSAGE } : {}),
          });
          if (__DEV__) console.warn('[Prompt] request failed');
          const normalizedError = isPromptFailureError(error)
            ? error
            : createPromptFailureError(promptFailure);

          hapticErrorOnce();
          setStatusIfActive('error');
          error = normalizedError;
        }
        setDataStreamIfActive(null);
        throw error;
      } finally {
        if (stopActiveRequestRef.current === stopCurrentRequest) {
          stopActiveRequestRef.current = null;
        }
        if (activePromptRef.current?.token === requestToken) {
          activePromptRef.current = null;
        }
        if (controllerRef.current === controller) {
          controllerRef.current = null;
        }
      }
    },
    [
      limitInfo,
      onFinish,
      onJobMeta,
      onPromptSealed,
      onRequestMeta,
      resumePendingRequestInternal,
      signMessage,
      user,
      userId,
      walletAddress,
    ]
  );

  // Stop locally first. The cancel request (signature, possibly a sealed attestation) runs in the
  // background and never delays it.
  const stop = useCallback(async () => {
    const activePrompt = activePromptRef.current;
    const sendCancel = () => {
      if (activePrompt) void cancelPromptRequest(activePrompt).catch(() => {});
    };
    if (stopActiveRequestRef.current) {
      // The stream is aborted synchronously when this starts; the cancel goes out before the
      // partial answer is saved.
      const saving = stopActiveRequestRef.current();
      sendCancel();
      await saving;
      return;
    }

    // Invalidate any in-flight request immediately to prevent late UI updates.
    requestTokenRef.current += 1;
    controllerRef.current?.abort();
    controllerRef.current = null;
    activePromptRef.current = null;
    setStatus('ready');
    setDataStream(null);
    sendCancel();
  }, [cancelPromptRequest]);

  const loadChat = useCallback((newChatId: string, newMessages: ChatMessage[]) => {
    const dedupedMessages = dedupeMessagesById(newMessages);
    activeChatIdRef.current = newChatId;
    setChatId(newChatId);
    messagesRef.current = dedupedMessages;
    setMessages(dedupedMessages);
    setStatus('ready');
    setDataStream(null);
  }, []);

  const startNewChat = useCallback(() => {
    const newId = generateId();
    activeChatIdRef.current = newId;
    setChatId(newId);
    messagesRef.current = [];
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
    buildPromptRequest,
    sendPromptRequest,
    resumePendingRequest,
    stop,
    setMessages,
    loadChat,
    startNewChat,
    clearLimitInfo,
    clearEntitlementState,
  };
}
