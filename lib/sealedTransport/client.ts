// App-owned transport for pryv.sealed.v1 (docs/SEALED_INFERENCE.md in pryv-chat-ui). lib/sealed
// is the shared, byte-identical protocol module; this file adds attestation caching, HTTP and
// the mobile policy store. Every check runs before content leaves the device.
import {
  check,
  concat,
  decodeUtf8,
  fromBase64,
  notVerified,
  randomBytes,
  SealedError,
  SealedOutcomeUnknownError,
  SealedReplayError,
  toHex,
} from '@/lib/sealed/bytes';
import { type PolicyStore, selectPolicy, type SignerKeys } from '@/lib/sealed/policy';
import {
  encodeInnerRequest,
  errorCode,
  type InnerRequest,
  isReusable,
  isSealedReplay,
  isUnknownKey,
  openResponse,
  type SealedKey,
  sealRequest,
  verifySealedKey,
} from '@/lib/sealed/protocol';

type Reader = { read(): Promise<{ done: boolean; value?: Uint8Array }>; cancel(reason?: unknown): Promise<void> };

export type SealedFetchResponse = {
  status: number;
  redirected?: boolean;
  headers: { get(name: string): string | null };
  body: { getReader(): Reader } | null;
  text(): Promise<string>;
};

// expo/fetch on device: it streams binary bodies and uses the platform TLS stack (on Android the
// hybrid TLS OkHttp client). Tests inject a fake.
export type SealedFetch = (
  url: string,
  init: {
    method: 'GET' | 'POST';
    headers: Record<string, string>;
    body?: Uint8Array;
    signal?: AbortSignal;
    credentials: 'omit';
  }
) => Promise<SealedFetchResponse>;

// expo/fetch sets no timeouts of its own (iOS timeoutInterval 0, OkHttp timeouts 0).
export type SealedTimeouts = { policyMs: number; attestationMs: number; responseMs: number };
export const DEFAULT_TIMEOUTS: SealedTimeouts = { policyMs: 10_000, attestationMs: 30_000, responseMs: 60_000 };

export type SealedClientOptions = {
  baseUrl: string;
  fetch: SealedFetch;
  signers: SignerKeys;
  // Build-time signed policy envelope, and an optional URL serving a newer signed copy.
  policy?: string | null;
  policyUrl?: string | null;
  policyStore: PolicyStore;
  root: Uint8Array;
  maxBodyBytes: number;
  now?: () => number;
  timeouts?: Partial<SealedTimeouts>;
};

// `notBefore`: the lowest inner ts to use (a status read never goes out earlier than its prompt).
// `promptKeyId`: for a request status read, the key_id that sealed the prompt, kept with its
// pending request across restarts, when this client's ledger has none. `onPromptSealed`: called
// with a prompt's key_id and ts as it is sealed (again after re-attesting), so the caller can keep
// them with its pending request. No key_id once two keys sealed the prompt: each enclave answers
// only for itself, so none of them can show that the prompt never ran.
export type SealedPromptEntry = { keyId?: string; ts: number };
export type SealedRequest = Omit<InnerRequest, 'rid' | 'ts'> & {
  notBefore?: number;
  promptKeyId?: string;
  onPromptSealed?: (entry: SealedPromptEntry) => void;
};
export type SealedResponse = {
  status: number;
  headers: [string, string][];
  body: AsyncGenerator<Uint8Array>;
  cancel(): void;
  // Request status reads only: sealed under the only key_id that ever sealed the prompt this client
  // sent with that x-request-id. Only then does a 404 prove that no enclave received it.
  sameKeyAsPrompt?: boolean;
};

// Prompts this client sealed, by x-request-id: their inner ts and key_ids. Kept past every window
// that can matter (300 s ts skew, 660 s tombstones).
const PROMPT_LEDGER_MS = 15 * 60_000;
const PROMPT_LEDGER_MAX = 256;
const REQUEST_STATUS = /^\/prompt\/requests\/([^/]+)$/;

// The shared errors (lib/sealed/bytes.ts): SealedOutcomeUnknownError once a sealed request may
// have reached the enclave, and its subclass SealedReplayError for an authenticated replay.
export { SealedOutcomeUnknownError, SealedReplayError };

// A plaintext refusal of the attestation request, before any content was sent. It is
// unauthenticated, so its code goes in `plaintextCode`, never in `code`.
export class SealedHttpError extends Error {
  readonly status: number;
  readonly plaintextCode?: string;
  constructor(status: number, plaintextCode?: string) {
    super(`Sealed request failed (HTTP ${status}${plaintextCode ? ` ${plaintextCode}` : ''}).`);
    this.name = 'SealedHttpError';
    this.status = status;
    this.plaintextCode = plaintextCode;
  }
}

// Attestation could not complete (network, timeout or service failure). Nothing was sent.
export class SealedAttestationError extends Error {
  readonly code = 'SEALED_ATTESTATION_FAILED';
  constructor(cause: unknown) {
    super('The inference service could not be verified. Nothing was sent.');
    this.name = 'SealedAttestationError';
    (this as { cause?: unknown }).cause = cause;
  }
}

export class SealedBodyTooLargeError extends Error {
  readonly code = 'SEALED_BODY_TOO_LARGE';
  constructor(limit: number) {
    super(`Attachments are too large for verified inference on this device. Keep each request under ${Math.floor(limit / (1024 * 1024))} MB.`);
    this.name = 'SealedBodyTooLargeError';
  }
}

// Attestation responses and policy files are read through a 64 KiB cap, plaintext error bodies
// through a 16 KiB one.
const MAX_ATTESTATION_RESPONSE = 64 * 1024;
const MAX_POLICY_RESPONSE = 64 * 1024;
const MAX_ERROR_BODY = 16 * 1024;

// Reads at most `limit` bytes. Over the limit: null, and the rest is never read.
async function readCapped(res: SealedFetchResponse, limit: number): Promise<Uint8Array | null> {
  if (!res.body) return new Uint8Array(0);
  const reader = res.body.getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) return concat(...parts);
      if (!value?.length) continue;
      size += value.length;
      if (size > limit) return null;
      parts.push(value);
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
}

// A plaintext error is unauthenticated: its code goes in `plaintextCode`, never in `code`.
async function plaintextReply(res: SealedFetchResponse) {
  const body = (await readCapped(res, MAX_ERROR_BODY).catch(() => null)) ?? new Uint8Array(0);
  const code = errorCode(body);
  const plaintextCode = typeof code === 'string' && /^[A-Z][A-Z0-9_]{0,63}$/.test(code) ? code : undefined;
  const message = `Sealed request failed (HTTP ${res.status}${plaintextCode ? ` ${plaintextCode}` : ''}).`;
  return { body, status: res.status, plaintextCode, message };
}

// Redirects are refused: iOS URLSession follows them (and sets `redirected`), Android does not.
function assertDirect(res: SealedFetchResponse) {
  if (res.redirected || (res.status >= 300 && res.status < 400)) throw new SealedError('redirect');
}

// A signal that aborts after `ms` or when `parent` aborts, and `race()`, which settles the
// awaited work at that moment even if it ignores the signal. clearTimer() keeps the link to
// `parent`, so a response body stays cancellable after its headers arrived.
function deadline(ms: number, parent?: AbortSignal) {
  const controller = new AbortController();
  let fail: (error: unknown) => void = () => {};
  const expired = new Promise<never>((_, reject) => {
    fail = reject;
  });
  expired.catch(() => {});
  const stop = (reason: string) => {
    controller.abort();
    fail(new SealedError(reason));
  };
  const timer = setTimeout(() => stop('timeout'), ms);
  if (parent?.aborted) stop('aborted');
  else parent?.addEventListener('abort', () => stop('aborted'), { once: true });
  return {
    signal: controller.signal,
    race: <T,>(work: Promise<T>) => Promise.race([work, expired]),
    clearTimer: () => clearTimeout(timer),
  };
}

// Stop waiting when `signal` aborts. The awaited work itself continues.
function abortable<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise;
  if (signal.aborted) return Promise.reject(new SealedError('aborted'));
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(new SealedError('aborted'));
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener('abort', onAbort);
        resolve(value);
      },
      (error) => {
        signal.removeEventListener('abort', onAbort);
        reject(error);
      }
    );
  });
}

async function* chunksOf(reader: Reader) {
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) return;
      if (value?.length) yield value;
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
}

export type SealedClient = ReturnType<typeof createSealedClient>;

export function createSealedClient(options: SealedClientOptions) {
  const now = options.now ?? Date.now;
  const timeouts = { ...DEFAULT_TIMEOUTS, ...options.timeouts };
  const base = options.baseUrl.replace(/\/+$/, '');
  let verified: SealedKey | null = null;
  let attesting: Promise<SealedKey> | null = null;

  async function fetchPolicy() {
    if (!options.policyUrl) return null;
    const limit = deadline(timeouts.policyMs);
    try {
      const res = await limit.race(options.fetch(options.policyUrl, { method: 'GET', headers: { accept: 'application/json' }, signal: limit.signal, credentials: 'omit' }));
      assertDirect(res);
      if (res.status !== 200) return null;
      const body = await limit.race(readCapped(res, MAX_POLICY_RESPONSE));
      return body ? decodeUtf8(body) : null;
    } catch {
      // Unreachable, slow or oversized: the build-time copy still applies.
      return null;
    } finally {
      limit.clearTimer();
    }
  }

  async function attest(): Promise<SealedKey> {
    const policy = selectPolicy([options.policy, await fetchPolicy()], options.signers, options.policyStore, now());
    const nonce = randomBytes(32);
    const limit = deadline(timeouts.attestationMs);
    let json: Record<string, unknown>;
    try {
      const res = await limit.race(options.fetch(`${base}/.well-known/pryv-sealed-key`, {
        method: 'POST',
        headers: { 'content-type': 'application/octet-stream', accept: 'application/json' },
        body: nonce,
        signal: limit.signal,
        credentials: 'omit',
      }));
      assertDirect(res);
      if (res.status !== 200) {
        const reply = await limit.race(plaintextReply(res));
        throw new SealedHttpError(reply.status, reply.plaintextCode);
      }
      const body = await limit.race(readCapped(res, MAX_ATTESTATION_RESPONSE));
      check(body, 'attestation response');
      try {
        json = JSON.parse(decodeUtf8(body));
      } catch {
        throw new SealedError('attestation response');
      }
    } finally {
      limit.clearTimer();
    }
    check(json?.v === 1 && Object.keys(json).sort().join() === 'attestation,keyConfig,v', 'attestation response');
    return verifySealedKey({
      attestation: fromBase64(json.attestation as string),
      keyConfig: fromBase64(json.keyConfig as string),
      nonce,
      policy,
      root: options.root,
      now: now(),
    });
  }

  // A verified key is reused until reuseUntil (at most 10 minutes). Concurrent callers share one
  // attestation, bounded by its own timeouts; each caller can stop waiting with its signal.
  async function key(signal?: AbortSignal) {
    if (isReusable(verified, now())) return verified;
    verified = null;
    if (!attesting) {
      const pending = attest();
      attesting = pending;
      pending.then(
        (next) => {
          if (attesting === pending) verified = next;
        },
        () => {}
      ).finally(() => {
        if (attesting === pending) attesting = null;
      });
    }
    return abortable(attesting, signal);
  }

  async function currentKey(signal?: AbortSignal) {
    try {
      return await key(signal);
    } catch (error) {
      // Verification failures (and aborts) keep their reason. Anything else, including a
      // timeout, failed before content was sent.
      if (error instanceof SealedError && error.reason === 'aborted') throw error;
      throw error instanceof SealedError && error.reason !== 'timeout' ? notVerified(error.reason) : new SealedAttestationError(error);
    }
  }

  // The returned deadline keeps running until send() has the sealed response head. The body can
  // then stream for minutes, still cancellable through `signal`.
  async function post(sealedKey: SealedKey, inner: Uint8Array, signal?: AbortSignal) {
    const sealed = sealRequest(sealedKey, inner);
    const limit = deadline(timeouts.responseMs, signal);
    try {
      const res = await limit.race(options.fetch(`${base}/v3/sealed`, {
        method: 'POST',
        headers: { 'content-type': 'application/pryv-sealed-request', accept: 'application/pryv-sealed-response' },
        body: sealed.body,
        signal: limit.signal,
        credentials: 'omit',
      }));
      return { res, sealed, limit };
    } catch (error) {
      limit.clearTimer();
      throw error;
    }
  }

  // The inner request (and its rid and ts) is sealed once per call. On 412 SEALED_UNKNOWN_KEY the
  // same inner request is sealed again under a freshly attested key, so a forged 412 cannot make
  // the enclave run it twice. Once the first copy has left, every failure other than an abort or
  // an authenticated replay leaves the outcome unknown.
  const prompts = new Map<string, { ts: number; keyIds: Set<string> }>();
  const requestIdOf = (request: SealedRequest) => request.headers.find(([name]) => name === 'x-request-id')?.[1];

  async function send(request: SealedRequest, signal?: AbortSignal): Promise<SealedResponse> {
    if (request.body.length > options.maxBodyBytes) throw new SealedBodyTooLargeError(options.maxBodyBytes);
    const clock = now();
    for (const [id, entry] of prompts) {
      if (entry.ts < clock - PROMPT_LEDGER_MS || prompts.size > PROMPT_LEDGER_MAX) prompts.delete(id);
    }
    const prompt = request.method === 'POST' && request.path === '/prompt' ? requestIdOf(request) : undefined;
    const statusOf = request.method === 'GET' ? REQUEST_STATUS.exec(request.path)?.[1] : undefined;
    const ledger = statusOf ? prompts.get(statusOf) : undefined;
    // A status read's ts is never earlier than its prompt's, so a clock that steps back cannot
    // weaken the tombstone guarantee (docs/SEALED_INFERENCE.md, "Sealed request").
    const ts = Math.max(clock, ledger?.ts ?? 0, request.notBefore ?? 0);
    const { notBefore: _notBefore, promptKeyId, onPromptSealed, ...fields } = request;
    const onlyKey = (keyIds: Set<string>) => (keyIds.size === 1 ? [...keyIds][0] : undefined);
    const promptKey = ledger ? onlyKey(ledger.keyIds) : promptKeyId;
    const record = (keyId: Uint8Array) => {
      if (!prompt) return;
      const keyIds = (prompts.get(prompt)?.keyIds ?? new Set<string>()).add(toHex(keyId));
      prompts.set(prompt, { ts, keyIds });
      onPromptSealed?.({ keyId: onlyKey(keyIds), ts });
    };
    const inner = encodeInnerRequest({ ...fields, rid: toHex(randomBytes(16)), ts });
    const firstKey = await currentKey(signal);
    if (signal?.aborted) throw new SealedError('aborted');
    let limit: ReturnType<typeof deadline> | undefined;
    let cancel = () => {};
    try {
      let sentKey = firstKey;
      record(sentKey.keyId);
      let { res, sealed, limit: first } = await post(firstKey, inner, signal);
      limit = first;
      if (res.status === 412) {
        const reply = await limit.race(plaintextReply(res));
        if (!isUnknownKey(reply.status, reply.body)) {
          throw new SealedOutcomeUnknownError(reply.message, { status: reply.status, plaintextCode: reply.plaintextCode });
        }
        limit.clearTimer();
        if (verified === firstKey) verified = null;
        sentKey = await currentKey(signal);
        record(sentKey.keyId);
        ({ res, sealed, limit } = await post(sentKey, inner, signal));
      }
      assertDirect(res);
      const type = res.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
      if (res.status !== 200 || type !== 'application/pryv-sealed-response' || !res.body) {
        const reply = await limit.race(plaintextReply(res));
        throw new SealedOutcomeUnknownError(reply.message, { status: reply.status, plaintextCode: reply.plaintextCode });
      }
      const reader = res.body.getReader();
      // Cancels the network read directly, so it never waits on a pending chunk.
      cancel = () => {
        void reader.cancel().catch(() => {});
      };
      const opened = await limit.race(openResponse(sealed.responseKey, chunksOf(reader)));
      const sameKeyAsPrompt = statusOf ? promptKey !== undefined && promptKey === toHex(sentKey.keyId) : undefined;
      if (opened.status !== 409) return { status: opened.status, headers: opened.headers, body: opened.body, cancel, sameKeyAsPrompt };
      const body = await limit.race((async () => {
        const parts: Uint8Array[] = [];
        for await (const part of opened.body) parts.push(part);
        return concat(...parts);
      })());
      // Authenticated by the enclave: it already received this request and the first copy may
      // have run, so callers check the request status instead of resending.
      if (isSealedReplay(opened.status, body)) throw new SealedReplayError();
      return { status: opened.status, headers: opened.headers, body: (async function* () { if (body.length) yield body; })(), cancel };
    } catch (error) {
      cancel();
      if (signal?.aborted || error instanceof SealedOutcomeUnknownError) throw error;
      throw new SealedOutcomeUnknownError(undefined, { cause: error });
    } finally {
      limit?.clearTimer();
    }
  }

  return {
    send,
    attest: (signal?: AbortSignal) => currentKey(signal),
    clear() {
      verified = null;
    },
  };
}
