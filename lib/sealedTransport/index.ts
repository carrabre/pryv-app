// Sealed TEE requests for verified-only builds (docs/SEALED_INFERENCE.md, "Sealed request").
// Callers keep their plaintext request shapes; this module maps them to inner requests and maps
// sealed responses back to the shapes the existing handling expects.
import { TEE_ENCLAVE_URL } from '@/constants/api';
import { concat, decodeUtf8, fromBase64, SealedError, SealedOutcomeUnknownError, SealedReplayError, utf8 } from '@/lib/sealed/bytes';
import { AWS_NITRO_ROOT_G1 } from '@/lib/sealed/nitro';
import { parseSigners } from '@/lib/sealed/policy';
import { buildHttpError, type NdjsonStreamMeta } from '@/utils/ndjson';
import { createSealedClient, type SealedClient, type SealedFetch, type SealedPromptEntry, type SealedRequest, type SealedResponse } from './client';
import { sealedPolicyStore } from './policyStore';

export {
  SealedAttestationError,
  SealedBodyTooLargeError,
  SealedHttpError,
  SealedOutcomeUnknownError,
  SealedReplayError,
  createSealedClient,
  type SealedClient,
  type SealedFetch,
  type SealedPromptEntry,
} from './client';

// ChaCha20-Poly1305 and base64 run at about 2 MB/s in Hermes. A 4 MiB body takes about 3 s to
// encode and seal on an Apple M1-class CPU, so larger requests are refused before sealing.
export const SEALED_BODY_LIMIT = 4 * 1024 * 1024;

const JSON_TYPE = 'application/json';
const NDJSON_TYPE = 'application/x-ndjson';
const ID = '[A-Za-z0-9][A-Za-z0-9._~-]{0,127}';
// Verified-only builds approve previews statelessly with the encrypted chat V2 receipt, so
// /pii/approve is not among them.
const ROUTES: [TeeRequest['method'], RegExp, string][] = [
  ['POST', /^\/pii\/preview$/, JSON_TYPE],
  ['POST', /^\/prompt$/, NDJSON_TYPE],
  ['POST', /^\/prompt\/cancel$/, JSON_TYPE],
  ['GET', new RegExp(`^/prompt/jobs/${ID}$`), JSON_TYPE],
  ['GET', new RegExp(`^/prompt/jobs/${ID}/stream$`), NDJSON_TYPE],
  ['GET', new RegExp(`^/prompt/requests/${ID}$`), JSON_TYPE],
];
// Headers the TEE reads. Anything else, such as x-auth-message, is dropped.
const HEADERS = new Set([
  'content-type',
  'accept',
  'x-request-id',
  'prefer',
  'x-wallet-address',
  'x-pryv-tee-auth-message',
  'x-pryv-tee-auth-signature',
  'x-auth-sig',
]);

export type TeeRequest = {
  method: 'GET' | 'POST';
  path: string;
  query?: Record<string, string | undefined>;
  headers?: Record<string, string>;
  body?: string;
  signal?: AbortSignal;
  // The lowest inner ts to use, such as a prompt's own ts for its status read after a restart.
  notBefore?: number;
  // A request status read after a restart: the key_id that sealed the prompt (its pending record).
  promptKeyId?: string;
  // A prompt: told its key_id and ts as it is sealed, to keep them with the pending request.
  onPromptSealed?: (entry: SealedPromptEntry) => void;
};

export function toSealedRequest(request: TeeRequest): SealedRequest {
  const route = ROUTES.find(([method, pattern]) => method === request.method && pattern.test(request.path));
  if (!route || (request.method === 'GET') !== (request.body === undefined)) throw new SealedError('route');
  const headers = new Map<string, string>();
  for (const [name, value] of Object.entries(request.headers ?? {})) {
    const lower = name.toLowerCase();
    if (!HEADERS.has(lower) || typeof value !== 'string') continue;
    if (!/^[\t\x20-\x7e]*$/.test(value)) throw new SealedError('header');
    headers.set(lower, value);
  }
  if (!headers.has('accept')) headers.set('accept', route[2]);
  // The enclave reserves each prompt's request id (and refuses a tombstoned one), so a sealed
  // /prompt always carries x-request-id.
  if (request.path === '/prompt' && !headers.get('x-request-id')?.trim()) throw new SealedError('request id');
  const query = new URLSearchParams();
  for (const [name, value] of Object.entries(request.query ?? {})) {
    if (typeof value === 'string' && value) query.set(name, value);
  }
  return {
    method: request.method,
    path: request.path,
    query: query.toString(),
    headers: [...headers],
    body: request.body === undefined ? new Uint8Array(0) : utf8(request.body),
    ...(request.notBefore === undefined ? {} : { notBefore: request.notBefore }),
    ...(request.promptKeyId === undefined ? {} : { promptKeyId: request.promptKeyId }),
    ...(request.onPromptSealed === undefined ? {} : { onPromptSealed: request.onPromptSealed }),
  };
}

// A test root is honoured only in development builds, with a visible warning. Production builds
// compile this branch away and always pin the AWS Nitro Enclaves Root G1.
function trustRoot() {
  if (__DEV__) {
    const testRoot = process.env.EXPO_PUBLIC_PRYV_SEALED_TEST_ROOT;
    if (testRoot) {
      showTestRootWarning();
      return fromBase64(testRoot);
    }
  }
  return AWS_NITRO_ROOT_G1;
}

// The root layout also shows a persistent banner whenever a test root is configured.
function showTestRootWarning() {
  console.warn('[pryv] TEST attestation root in use. This development build does not verify a real enclave.');
}

let client: SealedClient | null = null;

// Tests and the development self-test install their own client.
export function setSealedClient(next: SealedClient | null) {
  client = next;
}

export function defaultSealedClient(): SealedClient {
  if (client) return client;
  if (!TEE_ENCLAVE_URL) throw new Error('TEE enclave URL not configured');
  const signers = process.env.EXPO_PUBLIC_PRYV_SEALED_SIGNERS;
  if (!signers) throw new Error('This build cannot verify the inference service. Remote processing is blocked.');
  // Loaded lazily: expo/fetch needs its native module, which Jest does not have.
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { fetch } = require('expo/fetch') as { fetch: SealedFetch };
  client = createSealedClient({
    baseUrl: TEE_ENCLAVE_URL,
    fetch,
    signers: parseSigners(signers),
    policy: process.env.EXPO_PUBLIC_PRYV_SEALED_POLICY || null,
    policyUrl: process.env.EXPO_PUBLIC_PRYV_SEALED_POLICY_URL || null,
    policyStore: sealedPolicyStore,
    root: trustRoot(),
    maxBodyBytes: SEALED_BODY_LIMIT,
  });
  return client;
}

function abortError() {
  const error = new Error('Request aborted');
  error.name = 'AbortError';
  return error;
}

async function send(request: TeeRequest, sealed: SealedClient) {
  try {
    return await sealed.send(toSealedRequest(request), request.signal);
  } catch (error) {
    if (request.signal?.aborted) throw abortError();
    throw error;
  }
}

async function readBody(response: SealedResponse) {
  const parts: Uint8Array[] = [];
  for await (const part of response.body) parts.push(part);
  return decodeUtf8(concat(...parts));
}

export type SealedTextResponse = {
  ok: boolean;
  status: number;
  headers: [string, string][];
  text(): Promise<string>;
  // Request status reads: sealed under the prompt's key_id, so a 404 proves "never received".
  sameKeyAsPrompt?: boolean;
};

// After the sealed head, the rest of a JSON body must arrive within this time.
const JSON_BODY_TIMEOUT_MS = 60_000;

async function readBodyWithin(response: SealedResponse, ms: number) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const stalled = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new SealedError('timeout')), ms);
    });
    return await Promise.race([readBody(response), stalled]);
  } finally {
    clearTimeout(timer);
  }
}

// JSON routes: the whole decrypted body, behind the parts of Response the callers use.
export async function sealedTeeFetch(
  request: TeeRequest,
  sealed: SealedClient = defaultSealedClient(),
  options: { bodyTimeoutMs?: number } = {}
): Promise<SealedTextResponse> {
  const response = await send(request, sealed);
  let text: string;
  try {
    text = await readBodyWithin(response, options.bodyTimeoutMs ?? JSON_BODY_TIMEOUT_MS);
  } catch (error) {
    response.cancel();
    if (request.signal?.aborted) throw abortError();
    if (error instanceof SealedError && error.reason === 'timeout') throw new SealedOutcomeUnknownError(undefined, { cause: error });
    throw error;
  }
  return {
    ok: response.status >= 200 && response.status < 300,
    status: response.status,
    headers: response.headers,
    text: async () => text,
    ...(response.sameKeyAsPrompt === undefined ? {} : { sameKeyAsPrompt: response.sameKeyAsPrompt }),
  };
}

// A sealed request that left the device and then failed (lost connection, timeout, plaintext
// error, or a reply that broke off), including an authenticated replay (SealedReplayError is a
// subclass). The caller checks the request status before reporting a failure, and marks text
// already shown as incomplete if no result turns up.
export function isSealedOutcomeUnknown(error: unknown): error is SealedOutcomeUnknownError {
  return error instanceof SealedOutcomeUnknownError;
}

// Only a replay reported inside an authenticated sealed response counts. A plaintext 409 is a
// transport failure (SealedOutcomeUnknownError).
export function isSealedReplayError(error: unknown): error is SealedReplayError {
  return error instanceof SealedReplayError;
}

const INACTIVITY_TIMEOUT_MS = 180_000;

// Same contract as utils/ndjson streamNdjson for parsed lines and inner HTTP errors
// (NdjsonHttpError, authenticated by the enclave). AbortError on abort, SealedReplayError for an
// authenticated replay, SealedOutcomeUnknownError for any other failure after the request left,
// including a reply that ends before its final frame. Failures before anything was sent
// (verification, size, route) are final. A caller may stop reading after the authenticated
// {"complete": true} line: everything up to it is authenticated and in order, and returning
// from the loop cancels the rest of the stream.
export async function* streamSealedNdjson(
  request: TeeRequest,
  _meta: NdjsonStreamMeta = {},
  sealed: SealedClient = defaultSealedClient(),
  options: { inactivityTimeoutMs?: number } = {}
): AsyncGenerator<{ [key: string]: any }> {
  const response = await send(request, sealed);
  if (response.status < 200 || response.status >= 300) {
    let text = '';
    try {
      text = await readBodyWithin(response, JSON_BODY_TIMEOUT_MS);
    } catch (error) {
      response.cancel();
      if (request.signal?.aborted) throw abortError();
      throw new SealedOutcomeUnknownError(undefined, { cause: error });
    }
    throw buildHttpError(response.status, '', text);
  }

  const decoder = new TextDecoder('utf-8', { fatal: true });
  const iterator = response.body[Symbol.asyncIterator]();
  const signal = request.signal;
  const aborted = new Promise<never>((_, reject) => {
    if (signal?.aborted) reject(abortError());
    signal?.addEventListener('abort', () => reject(abortError()), { once: true });
  });
  aborted.catch(() => {});
  let buffer = '';
  let multiLine = '';
  const parse = (line: string) => {
    if (!line.trim()) return null;
    try {
      const parsed = JSON.parse(multiLine ? `${multiLine}\n${line}` : line);
      multiLine = '';
      return parsed;
    } catch {
      multiLine = multiLine ? `${multiLine}\n${line}` : line;
      if (multiLine.length > 10000) multiLine = '';
      return null;
    }
  };
  try {
    while (true) {
      // Armed from the sealed head on, between any two chunks.
      let timer: ReturnType<typeof setTimeout> | undefined;
      const stalled = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('stalled')), options.inactivityTimeoutMs ?? INACTIVITY_TIMEOUT_MS);
      });
      let next: IteratorResult<Uint8Array>;
      try {
        next = await Promise.race([iterator.next(), stalled, aborted]);
      } finally {
        clearTimeout(timer);
      }
      if (next.done) break;
      buffer += decoder.decode(next.value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';
      for (const line of lines) {
        const parsed = parse(line);
        if (parsed) yield parsed;
      }
    }
    buffer += decoder.decode();
    for (const line of buffer.split('\n')) {
      const parsed = parse(line);
      if (parsed) yield parsed;
    }
  } catch (error) {
    response.cancel();
    if (request.signal?.aborted) throw abortError();
    throw new SealedOutcomeUnknownError(undefined, { cause: error });
  } finally {
    response.cancel();
  }
}
