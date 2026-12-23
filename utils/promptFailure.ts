export interface PromptFailureInfo {
  userMessage: string;
  rawMessage?: string;
  statusCode?: number;
  code?: string;
  requestId?: string;
  jobId?: string;
}

export interface PromptFailureError extends Error, PromptFailureInfo {
  name: 'PromptFailureError';
}

export interface PromptJobSnapshotLike {
  jobId?: string;
  requestId?: string;
  error?:
    | {
        code?: string | null;
        message?: string | null;
      }
    | string
    | null;
}

const DEFAULT_FAILURE_MESSAGE = 'Generation failed. Please retry.';
// The answer arrived, but the encrypted chat could not be stored.
export const CHAT_SAVE_FAILED = 'CHAT_SAVE_FAILED';
// The connection stayed away for too long to keep waiting.
export const PROMPT_UNREACHABLE = 'PROMPT_UNREACHABLE';
// Neither says anything about the answer itself: the pending request stays, and opening its chat
// again continues.
export const isContinuedOnOpen = (failure?: { code?: unknown } | null): boolean =>
  failure?.code === CHAT_SAVE_FAILED || failure?.code === PROMPT_UNREACHABLE;

// Verified-only builds: the enclave never ran the prompt. A sealed 404 for its request status
// (PROMPT_NEVER_RECEIVED) tombstones the request id, and a sealed 409 REQUEST_ABANDONED refuses a
// prompt sent under such an id. Definitive, never an unknown outcome: the user sends the prompt
// again, under a new request id.
export const PROMPT_NEVER_RAN_MESSAGE = 'This prompt was not sent. Send it again.';
export const isPromptNeverRan = (failure?: { code?: unknown } | null): boolean =>
  failure?.code === 'PROMPT_NEVER_RECEIVED' || failure?.code === 'REQUEST_ABANDONED';
const DEFAULT_INTERRUPTED_MESSAGE = 'Connection interrupted. Please retry.';
// Verified-only builds: the prompt never left the device, and the error itself says why.
const NOT_SENT_ERRORS = ['SealedError', 'SealedAttestationError', 'SealedBodyTooLargeError'];

const readTrimmedString = (value: unknown): string | undefined => {
  if (typeof value !== 'string') {
    return undefined;
  }
  const trimmed = value.trim();
  return trimmed || undefined;
};

const readFiniteNumber = (value: unknown): number | undefined => {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }
  return undefined;
};

const getSnapshotRawMessage = (snapshot?: PromptJobSnapshotLike | null): string | undefined => {
  if (!snapshot) {
    return undefined;
  }

  if (typeof snapshot.error === 'string') {
    return readTrimmedString(snapshot.error);
  }

  if (snapshot.error && typeof snapshot.error === 'object') {
    return readTrimmedString(snapshot.error.message);
  }

  return undefined;
};

const getSnapshotCode = (snapshot?: PromptJobSnapshotLike | null): string | undefined => {
  if (!snapshot?.error || typeof snapshot.error !== 'object') {
    return undefined;
  }
  return readTrimmedString(snapshot.error.code);
};

const looksLikePromptFailureInfo = (value: unknown): value is Partial<PromptFailureInfo> =>
  Boolean(value) &&
  typeof value === 'object' &&
  ('userMessage' in (value as Record<string, unknown>) ||
    'rawMessage' in (value as Record<string, unknown>) ||
    'statusCode' in (value as Record<string, unknown>) ||
    'code' in (value as Record<string, unknown>));

export const isPromptFailureError = (value: unknown): value is PromptFailureError =>
  Boolean(
    value &&
      typeof value === 'object' &&
      (value as { name?: string }).name === 'PromptFailureError'
  );

export const normalizePromptFailure = ({
  error,
  snapshot,
  requestId,
  jobId,
  fallbackUserMessage,
}: {
  error?: unknown;
  snapshot?: PromptJobSnapshotLike | null;
  requestId?: string;
  jobId?: string;
  fallbackUserMessage?: string;
}): PromptFailureInfo => {
  const snapshotRawMessage = getSnapshotRawMessage(snapshot);
  const snapshotCode = getSnapshotCode(snapshot);
  const initialRequestId = readTrimmedString(requestId) || readTrimmedString(snapshot?.requestId);
  const initialJobId = readTrimmedString(jobId) || readTrimmedString(snapshot?.jobId);

  let userMessage: string | undefined;
  let rawMessage = snapshotRawMessage;
  let statusCode: number | undefined;
  let code = snapshotCode;
  let normalizedRequestId = initialRequestId;
  let normalizedJobId = initialJobId;
  let errorName: string | undefined;
  let errorMessage: string | undefined;

  if (isPromptFailureError(error)) {
    userMessage = readTrimmedString(error.userMessage);
    rawMessage = readTrimmedString(error.rawMessage) || rawMessage;
    statusCode = readFiniteNumber(error.statusCode);
    code = readTrimmedString(error.code) || code;
    normalizedRequestId = readTrimmedString(error.requestId) || normalizedRequestId;
    normalizedJobId = readTrimmedString(error.jobId) || normalizedJobId;
    errorName = error.name;
    errorMessage = readTrimmedString(error.message);
  } else if (looksLikePromptFailureInfo(error)) {
    const promptFailure = error as Partial<PromptFailureInfo>;
    userMessage = readTrimmedString(promptFailure.userMessage);
    rawMessage = readTrimmedString(promptFailure.rawMessage) || rawMessage;
    statusCode = readFiniteNumber(promptFailure.statusCode);
    code = readTrimmedString(promptFailure.code) || code;
    normalizedRequestId = readTrimmedString(promptFailure.requestId) || normalizedRequestId;
    normalizedJobId = readTrimmedString(promptFailure.jobId) || normalizedJobId;
  }

  if (error && typeof error === 'object') {
    const record = error as Record<string, unknown>;
    errorName = readTrimmedString(record.name) || errorName;
    errorMessage = readTrimmedString(record.message) || errorMessage;
    rawMessage = readTrimmedString(record.rawMessage) || rawMessage || errorMessage;
    statusCode = readFiniteNumber(record.statusCode) ?? readFiniteNumber(record.status) ?? statusCode;
    code = readTrimmedString(record.code) || code;
    normalizedRequestId = readTrimmedString(record.requestId) || normalizedRequestId;
    normalizedJobId = readTrimmedString(record.jobId) || normalizedJobId;
  } else if (typeof error === 'string') {
    errorMessage = readTrimmedString(error);
    rawMessage = rawMessage || errorMessage;
  }

  const isInterrupted =
    errorName === 'NdjsonTransportError' ||
    errorName === 'AbortError' ||
    statusCode === 0 ||
    /timeout/i.test(rawMessage || '') ||
    /network request failed/i.test(rawMessage || '');

  const normalizedUserMessage =
    userMessage ||
    readTrimmedString(fallbackUserMessage) ||
    (NOT_SENT_ERRORS.includes(errorName ?? '') ? errorMessage : undefined) ||
    (isInterrupted ? DEFAULT_INTERRUPTED_MESSAGE : DEFAULT_FAILURE_MESSAGE);

  return {
    userMessage: normalizedUserMessage,
    rawMessage: rawMessage || errorMessage,
    statusCode,
    code,
    requestId: normalizedRequestId,
    jobId: normalizedJobId,
  };
};

export const createPromptFailureError = (
  failure: PromptFailureInfo
): PromptFailureError => {
  const error = new Error(failure.rawMessage || failure.userMessage) as PromptFailureError;
  error.name = 'PromptFailureError';
  error.userMessage = failure.userMessage;
  error.rawMessage = failure.rawMessage;
  error.statusCode = failure.statusCode;
  error.code = failure.code;
  error.requestId = failure.requestId;
  error.jobId = failure.jobId;
  return error;
};

export const toPromptFailureError = (input: {
  error?: unknown;
  snapshot?: PromptJobSnapshotLike | null;
  requestId?: string;
  jobId?: string;
  fallbackUserMessage?: string;
}): PromptFailureError =>
  createPromptFailureError(normalizePromptFailure(input));

export const getPromptFailureMessage = (
  failure?: Partial<PromptFailureInfo> | null,
  fallback = DEFAULT_FAILURE_MESSAGE
): string =>
  readTrimmedString(failure?.userMessage) ||
  readTrimmedString(failure?.rawMessage) ||
  fallback;
