import { sha256 } from '@noble/hashes/sha2';
import { ml_kem768_x25519 } from '@noble/post-quantum/hybrid.js';
import { decodeUtf8, fromBase64, randomBytes, readUint, SealedError, SealedReplayError, toBase64, toHex, utf8 } from '@/lib/sealed/bytes';
import { encodeCbor } from '@/lib/sealed/cbor';
import type { AcceptedPolicy, PolicyStore } from '@/lib/sealed/policy';
import { encodeKeyConfig, openRequest, parseKeyConfig, sealResponse } from '@/lib/sealed/protocol';
import { signCose, testChain, testPayload, testSigners } from '@/lib/sealed/testing';
import {
  createSealedClient,
  SealedAttestationError,
  SealedBodyTooLargeError,
  SealedOutcomeUnknownError,
  type SealedFetchResponse,
  type SealedTimeouts,
} from '@/lib/sealedTransport/client';
import {
  isSealedOutcomeUnknown,
  isSealedReplayError,
  sealedTeeFetch,
  setSealedClient,
  streamSealedNdjson,
  toSealedRequest,
} from '@/lib/sealedTransport';
import { piiPreview } from '@/lib/pii/client';
import type { PiiPreviewRequest } from '@/lib/pii/types';

const EPOCH = '7e'.repeat(16);
const PCRS = new Map([0, 1, 2, 8].map((i) => [i, new Uint8Array(48).fill(i + 3)]));
const BASE = 'https://tee.example';
const POLICY_URL = 'https://www.example/.well-known/pryv-sealed-policy.json';

type Inner = { rid: string; ts: number; method: string; path: string; query: string; headers: [string, string][]; body: string };

function memoryStore(initial: AcceptedPolicy | null = null): PolicyStore & { value: AcceptedPolicy | null } {
  return {
    value: initial,
    load() {
      return this.value;
    },
    save(accepted) {
      this.value = accepted;
    },
  };
}

type ReplyOptions = { redirected?: boolean; chunks?: Uint8Array[]; hang?: boolean };

function reply(status: number, body: Uint8Array | string, type: string, options: ReplyOptions = {}) {
  const bytes = typeof body === 'string' ? utf8(body) : body;
  const state = { cancelled: false, release: () => {} };
  const response: SealedFetchResponse = {
    status,
    redirected: options.redirected ?? false,
    headers: { get: (name: string) => (name.toLowerCase() === 'content-type' ? type : null) },
    body: {
      getReader() {
        const chunks = options.chunks ?? [bytes];
        let index = 0;
        return {
          async read() {
            if (index < chunks.length) return { done: false, value: chunks[index++] };
            if (options.hang && !state.cancelled) {
              return new Promise<{ done: boolean; value?: Uint8Array }>((resolve) => {
                state.release = () => resolve({ done: true, value: undefined });
              });
            }
            return { done: true, value: undefined };
          },
          async cancel() {
            state.cancelled = true;
            state.release();
          },
        };
      },
    },
    text: async () => decodeUtf8(bytes),
  };
  return response;
}

// The stream without its final frame, whatever the frame padding.
function withoutFinalFrame(stream: Uint8Array) {
  for (let offset = 32; offset < stream.length; offset += 5 + readUint(stream, offset + 1, 4)) {
    if (stream[offset] === 1) return stream.subarray(0, offset);
  }
  throw new Error('no final frame');
}

const never = () => new Promise<never>(() => {});

// An in-process enclave: test attester, signed test policy and the shared protocol code.
function fakeEnclave(options: { respond?: (inner: Inner) => string[]; pcrs?: Map<number, Uint8Array>; sequence?: number } = {}) {
  let clock = Date.now();
  const chain = testChain(clock);
  const signers = testSigners();
  let seed = randomBytes(32);
  let keyConfig = encodeKeyConfig(ml_kem768_x25519.keygen(seed).publicKey, clock - 60_000, clock + 3600_000);
  let keyId = parseKeyConfig(keyConfig).keyId;
  // An enclave restart: a new key (and, in the real enclave, a new ledger).
  const rotateKey = () => {
    seed = randomBytes(32);
    keyConfig = encodeKeyConfig(ml_kem768_x25519.keygen(seed).publicKey, clock - 60_000, clock + 3600_000);
    keyId = parseKeyConfig(keyConfig).keyId;
  };
  const release = Object.fromEntries([0, 1, 2, 8].map((i) => [`pcr${i}`, toHex(PCRS.get(i) as Uint8Array)]));
  const policy = signers.sign({
    type: 'pryv.sealed-policy.v1',
    sequence: options.sequence ?? 5,
    issuedAt: clock - 1000,
    expiresAt: clock + 3600_000,
    releases: [{ epoch: EPOCH, ...release, notAfter: clock + 3600_000 }],
  });
  const calls: string[] = [];
  const inners: Inner[] = [];
  // Every inner request the enclave could open, including ones it then refused with 412.
  const opened: Inner[] = [];
  const control = {
    unknownKey: 0, truncate: false, cutAt: 0, splitEvery: 0, redirectAttestation: false, status: 200, hang: false,
    plain409: false, oversizeAttestation: false, hangAttestation: false, hangPolicy: false, oversizePolicy: false,
    stallHead: false, stallAfterHead: false, errorBody: '{"code":"SEALED_TOO_LARGE"}',
  };
  const fetch = jest.fn(async (url: string, init: { method: string; headers: Record<string, string>; body?: Uint8Array; signal?: AbortSignal }) => {
    calls.push(`${init.method} ${url.replace(BASE, '')}`);
    if (url === POLICY_URL) {
      if (control.hangPolicy) return never();
      return reply(200, control.oversizePolicy ? 'x'.repeat(70 * 1024) : policy, 'application/json');
    }
    if (url === `${BASE}/.well-known/pryv-sealed-key`) {
      if (control.hangAttestation) {
        return new Promise<never>((_, reject) => init.signal?.addEventListener('abort', () => reject(new Error('aborted'))));
      }
      if (control.oversizeAttestation) return reply(200, 'x'.repeat(65 * 1024), 'application/json');
      const payload = testPayload({
        timestamp: clock,
        pcrs: options.pcrs ?? PCRS,
        certificate: chain.leaf,
        cabundle: [chain.root, chain.intermediate],
        publicKey: sha256(keyConfig),
        userData: utf8(`pryv.sealed.v1:${EPOCH}`),
        nonce: init.body as Uint8Array,
      });
      const attestation = signCose(encodeCbor(payload), chain.leafKey.secretKey);
      return reply(200, JSON.stringify({ v: 1, keyConfig: toBase64(keyConfig), attestation: toBase64(attestation) }), 'application/json', {
        redirected: control.redirectAttestation,
      });
    }
    if (url === `${BASE}/v3/sealed`) {
      expect(init.headers['content-type']).toBe('application/pryv-sealed-request');
      // hdr = "PSR1" || key_id (8) || ...: an unknown key id is a plaintext 412.
      if (toHex((init.body as Uint8Array).subarray(4, 12)) !== toHex(keyId)) {
        return reply(412, '{"code":"SEALED_UNKNOWN_KEY"}', 'application/json');
      }
      const request = openRequest(init.body as Uint8Array, seed, keyId);
      const inner = JSON.parse(decodeUtf8(request.inner));
      expect(Object.keys(inner).sort()).toEqual(['body', 'headers', 'method', 'path', 'query', 'rid', 'ts', 'v']);
      inner.body = decodeUtf8(fromBase64(inner.body));
      opened.push(inner);
      if (control.unknownKey > 0) {
        control.unknownKey--;
        return reply(412, '{"code":"SEALED_UNKNOWN_KEY"}', 'application/json');
      }
      if (control.plain409) return reply(409, '{"code":"SEALED_REPLAY"}', 'application/json');
      if (control.stallHead) return reply(200, new Uint8Array(0), 'application/pryv-sealed-response', { chunks: [], hang: true });
      if (control.status !== 200) return reply(control.status, control.errorBody, 'application/json');
      inners.push(inner);
      const frames = (options.respond ?? (() => ['{"v":1,"status":200,"headers":[["content-type","application/json"]]}', '{"ok":true}', '']))(inner);
      let stream: Uint8Array = sealResponse(request.responseKey, randomBytes(32), frames.map(utf8));
      if (control.truncate) stream = withoutFinalFrame(stream);
      if (control.cutAt) stream = stream.subarray(0, control.cutAt);
      // The head frame arrives, then nothing: response_nonce (32) || flag || u32 len || ct.
      if (control.stallAfterHead) {
        return reply(200, stream, 'application/pryv-sealed-response', { chunks: [stream.subarray(0, 37 + readUint(stream, 33, 4))], hang: true });
      }
      const chunks: Uint8Array[] = [];
      const step = control.splitEvery || stream.length;
      for (let offset = 0; offset < stream.length; offset += step) chunks.push(stream.subarray(offset, offset + step));
      return reply(200, stream, 'application/pryv-sealed-response', { chunks, hang: control.hang });
    }
    throw new Error(`unexpected ${url}`);
  });
  const store = memoryStore();
  const client = (overrides: { maxBodyBytes?: number; store?: PolicyStore; policyUrl?: string; policy?: string | null; timeouts?: Partial<SealedTimeouts> } = {}) =>
    createSealedClient({
      baseUrl: BASE,
      fetch,
      signers: signers.keys,
      policy: overrides.policy === undefined ? policy : overrides.policy,
      policyUrl: overrides.policyUrl,
      policyStore: overrides.store ?? store,
      root: chain.root,
      maxBodyBytes: overrides.maxBodyBytes ?? 1024 * 1024,
      now: () => clock,
      timeouts: overrides.timeouts,
    });
  return {
    fetch,
    calls,
    inners,
    opened,
    control,
    store,
    client,
    rotateKey,
    advance(ms: number) {
      clock += ms;
    },
  };
}

const preview = (body = '{"message":"hi"}', signal?: AbortSignal) => ({
  method: 'POST' as const,
  path: '/pii/preview',
  headers: {
    'Content-Type': 'application/json',
    'X-Request-Id': 'req-1',
    'x-wallet-address': '0xabc',
    'x-auth-message': 'Pryv TEE | action=pii_preview | nonce=n | ts=t',
    'x-auth-sig': '0xsig',
    'x-pryv-tee-auth-message': 'Pryv TEE | action=pii_preview | nonce=n | ts=t',
    'x-pryv-tee-auth-signature': '0xsig',
    'User-Agent': 'PryvApp/1.0',
  },
  body,
  signal,
});

const attestations = (calls: string[]) => calls.filter((call) => call.endsWith('pryv-sealed-key')).length;
const sealedPosts = (calls: string[]) => calls.filter((call) => call.endsWith('/v3/sealed')).length;

describe('sealed transport', () => {
  it('attests, verifies, seals and opens a JSON route with only allowlisted headers', async () => {
    const tee = fakeEnclave();
    const response = await sealedTeeFetch(preview(), tee.client());
    expect(response).toMatchObject({ ok: true, status: 200 });
    expect(await response.text()).toBe('{"ok":true}');
    expect(tee.calls).toEqual(['POST /.well-known/pryv-sealed-key', 'POST /v3/sealed']);
    const [inner] = tee.inners;
    expect(inner).toMatchObject({ method: 'POST', path: '/pii/preview', query: '', body: '{"message":"hi"}' });
    expect(inner.headers).toEqual([
      ['content-type', 'application/json'],
      ['x-request-id', 'req-1'],
      ['x-wallet-address', '0xabc'],
      ['x-auth-sig', '0xsig'],
      ['x-pryv-tee-auth-message', 'Pryv TEE | action=pii_preview | nonce=n | ts=t'],
      ['x-pryv-tee-auth-signature', '0xsig'],
      ['accept', 'application/json'],
    ]);
    expect(tee.store.value).toEqual({ sequence: 5, sha256: expect.stringMatching(/^[0-9a-f]{64}$/) });
  });

  it('reuses a verified key for at most 10 minutes', async () => {
    const tee = fakeEnclave();
    const client = tee.client();
    await sealedTeeFetch(preview(), client);
    await sealedTeeFetch(preview(), client);
    tee.advance(600_001);
    await sealedTeeFetch(preview(), client);
    expect(attestations(tee.calls)).toBe(2);
  });

  it('on 412 SEALED_UNKNOWN_KEY attests again once and re-seals the same rid and ts', async () => {
    const tee = fakeEnclave();
    tee.control.unknownKey = 1;
    await expect(sealedTeeFetch(preview(), tee.client())).resolves.toMatchObject({ status: 200 });
    expect(attestations(tee.calls)).toBe(2);
    expect(tee.opened).toHaveLength(2);
    expect(tee.opened[1].rid).toBe(tee.opened[0].rid);
    expect(tee.opened[1].ts).toBe(tee.opened[0].ts);

    tee.control.unknownKey = 2;
    const twice = await sealedTeeFetch(preview(), tee.client()).catch((error) => error);
    expect(twice).toBeInstanceOf(SealedOutcomeUnknownError);
    // An unauthenticated code goes in plaintextCode, never in code.
    expect(twice).toMatchObject({ status: 412, plaintextCode: 'SEALED_UNKNOWN_KEY' });
    expect(twice.code).toBeUndefined();
  });

  it('retries only a 412 that carries SEALED_UNKNOWN_KEY', async () => {
    const tee = fakeEnclave();
    tee.control.status = 412;
    tee.control.errorBody = '{"code":"SOMETHING_ELSE"}';
    const error = await sealedTeeFetch(preview(), tee.client()).catch((caught) => caught);
    expect(error).toBeInstanceOf(SealedOutcomeUnknownError);
    expect(error).toMatchObject({ status: 412, plaintextCode: 'SOMETHING_ELSE' });
    expect(sealedPosts(tee.calls)).toBe(1);
  });

  it('refuses redirects, rollbacks, unknown releases and oversize bodies before sending content', async () => {
    const redirected = fakeEnclave();
    redirected.control.redirectAttestation = true;
    await expect(sealedTeeFetch(preview(), redirected.client())).rejects.toMatchObject({ reason: 'redirect' });
    expect(sealedPosts(redirected.calls)).toBe(0);

    const rolledBack = fakeEnclave({ sequence: 5 });
    await expect(sealedTeeFetch(preview(), rolledBack.client({ store: memoryStore({ sequence: 6, sha256: '0'.repeat(64) }) })))
      .rejects.toMatchObject({ reason: 'policy rollback' });
    await expect(sealedTeeFetch(preview(), rolledBack.client({ store: memoryStore({ sequence: 5, sha256: '0'.repeat(64) }) })))
      .rejects.toMatchObject({ reason: 'policy conflict' });
    expect(rolledBack.calls).toEqual([]);

    const unknownRelease = fakeEnclave({ pcrs: new Map([0, 1, 2, 8].map((i) => [i, new Uint8Array(48).fill(9)])) });
    await expect(sealedTeeFetch(preview(), unknownRelease.client())).rejects.toMatchObject({ reason: 'release' });
    expect(sealedPosts(unknownRelease.calls)).toBe(0);

    const large = fakeEnclave();
    await expect(sealedTeeFetch(preview('x'.repeat(2048)), large.client({ maxBodyBytes: 1024 }))).rejects.toBeInstanceOf(SealedBodyTooLargeError);
    expect(large.fetch).not.toHaveBeenCalled();
  });

  it('caps attestation responses and policy files at 64 KiB', async () => {
    const tee = fakeEnclave();
    tee.control.oversizeAttestation = true;
    await expect(sealedTeeFetch(preview(), tee.client())).rejects.toMatchObject({ reason: 'attestation response' });
    expect(sealedPosts(tee.calls)).toBe(0);

    // An oversized fetched policy is ignored; the build-time copy still applies.
    const policyTee = fakeEnclave();
    policyTee.control.oversizePolicy = true;
    await expect(sealedTeeFetch(preview(), policyTee.client({ policyUrl: POLICY_URL }))).resolves.toMatchObject({ status: 200 });
  });

  it('times out a stalled policy fetch or attestation and lets later requests attest again', async () => {
    const slowPolicy = fakeEnclave();
    slowPolicy.control.hangPolicy = true;
    await expect(sealedTeeFetch(preview(), slowPolicy.client({ policyUrl: POLICY_URL, timeouts: { policyMs: 20 } })))
      .resolves.toMatchObject({ status: 200 });

    const slowKey = fakeEnclave();
    const client = slowKey.client({ timeouts: { attestationMs: 30 } });
    slowKey.control.hangAttestation = true;
    await expect(sealedTeeFetch(preview(), client)).rejects.toBeInstanceOf(SealedAttestationError);
    slowKey.control.hangAttestation = false;
    await expect(sealedTeeFetch(preview(), client)).resolves.toMatchObject({ status: 200 });
    expect(attestations(slowKey.calls)).toBe(2);
  });

  it('times out a reply whose sealed head never arrives, as an unknown outcome', async () => {
    const tee = fakeEnclave();
    tee.control.stallHead = true;
    const error = await tee.client({ timeouts: { responseMs: 30 } }).send(toSealedRequest(preview())).catch((caught) => caught);
    expect(error).toBeInstanceOf(SealedOutcomeUnknownError);
    expect(error.cause).toMatchObject({ reason: 'timeout' });
    expect(sealedPosts(tee.calls)).toBe(1);
  });

  it('lets each caller stop waiting for a shared attestation', async () => {
    const tee = fakeEnclave();
    const client = tee.client({ timeouts: { attestationMs: 60_000 } });
    tee.control.hangAttestation = true;
    const first = new AbortController();
    const pending = sealedTeeFetch(preview('{}', first.signal), client);
    await new Promise((resolve) => setTimeout(resolve, 10));
    first.abort();
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    const second = new AbortController();
    const later = sealedTeeFetch(preview('{}', second.signal), client);
    second.abort();
    await expect(later).rejects.toMatchObject({ name: 'AbortError' });
    expect(attestations(tee.calls)).toBe(1);
  });

  it('turns transport failures during attestation into a final error', async () => {
    const tee = fakeEnclave();
    const client = tee.client();
    tee.fetch.mockImplementationOnce(async () => {
      throw new TypeError('Network request failed');
    });
    await expect(sealedTeeFetch(preview(), client)).rejects.toBeInstanceOf(SealedAttestationError);
  });

  it('has no sealed route for /pii/approve: verified-only builds approve with the encrypted chat receipt', () => {
    expect(() => toSealedRequest({ method: 'POST', path: '/pii/approve', body: '{}' })).toThrow(SealedError);
  });

  it('never seals a /prompt without x-request-id, which the enclave reserves', () => {
    expect(() => toSealedRequest({ method: 'POST', path: '/prompt', headers: { 'Content-Type': 'application/json' }, body: '{}' }))
      .toThrow(expect.objectContaining({ reason: 'request id' }));
    const sealed = toSealedRequest({ method: 'POST', path: '/prompt', headers: { 'X-Request-Id': 'request-1' }, body: '{}' });
    expect(sealed.headers).toContainEqual(['x-request-id', 'request-1']);
  });

  it('validates routes, ids, headers and GET bodies', () => {
    expect(toSealedRequest({ method: 'GET', path: '/prompt/jobs/job-1.a_b~c/stream', query: { userId: 'u', empty: '' } })).toMatchObject({
      query: 'userId=u',
      headers: [['accept', 'application/x-ndjson']],
    });
    for (const request of [
      { method: 'GET' as const, path: '/prompt/jobs/../x' },
      { method: 'GET' as const, path: '/prompt/jobs/a%2Fb' },
      { method: 'POST' as const, path: '/v2/chat', body: '{}' },
      { method: 'GET' as const, path: '/prompt/requests/r', body: '' },
      { method: 'POST' as const, path: '/prompt', headers: { 'x-request-id': 'a\nb' }, body: '{}' },
    ]) {
      expect(() => toSealedRequest(request)).toThrow(SealedError);
    }
  });
});

describe('sealed NDJSON streams', () => {
  const prompt = (signal?: AbortSignal) => ({
    method: 'POST' as const,
    path: '/prompt',
    headers: { 'Content-Type': 'application/json', 'X-Request-Id': 'request-1' },
    body: '{}',
    signal,
  });
  const ndjsonHead = '{"v":1,"status":200,"headers":[["content-type","application/x-ndjson"]]}';

  async function collect(stream: AsyncGenerator<Record<string, unknown>>) {
    const items: Record<string, unknown>[] = [];
    try {
      for await (const item of stream) items.push(item);
      return { items, error: null as unknown };
    } catch (error) {
      return { items, error };
    }
  }

  it('bounds a JSON body after its head and arms the stream timer at the head', async () => {
    const json = fakeEnclave();
    json.control.stallAfterHead = true;
    const read = await sealedTeeFetch(preview(), json.client(), { bodyTimeoutMs: 30 }).catch((error) => error);
    expect(read).toBeInstanceOf(SealedOutcomeUnknownError);
    expect(read.cause).toMatchObject({ reason: 'timeout' });

    const stream = fakeEnclave({ respond: () => [ndjsonHead, '{"jobId":"job-1"}\n', ''] });
    stream.control.stallAfterHead = true;
    const lines = streamSealedNdjson(prompt(), {}, stream.client(), { inactivityTimeoutMs: 30 });
    await expect(lines.next()).rejects.toBeInstanceOf(SealedOutcomeUnknownError);
  });

  it('never seals a status read earlier than its prompt, even after the clock steps back', async () => {
    const tee = fakeEnclave({ respond: (inner) => (inner.path === '/prompt'
      ? [ndjsonHead, '{"complete":true}\n', '']
      : ['{"v":1,"status":200,"headers":[["content-type","application/json"]]}', '{"status":"running"}', '']) });
    const client = tee.client();
    for await (const _line of streamSealedNdjson(prompt(), {}, client)) void _line;
    const promptTs = tee.opened[0].ts;
    tee.advance(-4 * 60_000);
    // The client attests again, and this enclave's key has to fit the new time.
    tee.rotateKey();
    const status = (id: string, notBefore?: number) =>
      sealedTeeFetch({ method: 'GET', path: `/prompt/requests/${id}`, query: { userId: 'u' }, headers: { 'X-Request-Id': 'read-1' }, notBefore }, client);
    await status('request-1');
    expect(tee.opened[1].ts).toBe(promptTs);
    // Other reads use the clock, or the floor the caller gives (a prompt from before a restart).
    await status('other-request');
    expect(tee.opened[2].ts).toBe(promptTs - 4 * 60_000);
    await status('other-request', promptTs + 5);
    expect(tee.opened[3].ts).toBe(promptTs + 5);
  });

  it('says whether a request status read went out under the prompt\'s key_id', async () => {
    const tee = fakeEnclave({ respond: (inner) => (inner.path === '/prompt'
      ? [ndjsonHead, '{"complete":true}\n', '']
      : ['{"v":1,"status":404,"headers":[["content-type","application/json"]]}', '{"error":"Not found"}', '']) });
    const client = tee.client();
    for await (const _line of streamSealedNdjson(prompt(), {}, client)) void _line;
    const status = (c = client) =>
      sealedTeeFetch({ method: 'GET', path: '/prompt/requests/request-1', query: { userId: 'u' }, headers: { 'X-Request-Id': 'read-1' } }, c);
    await expect(status()).resolves.toMatchObject({ status: 404, sameKeyAsPrompt: true });
    // After an enclave restart the read goes out under the new key: a 404 there proves nothing.
    tee.rotateKey();
    await expect(status()).resolves.toMatchObject({ status: 404, sameKeyAsPrompt: false });
    // A client that never sent the prompt (an app restart) cannot prove it either.
    await expect(status(tee.client())).resolves.toMatchObject({ status: 404, sameKeyAsPrompt: false });
  });

  it('reports a prompt\'s key_id and ts as it is sealed, so a status read after a restart can use them', async () => {
    const tee = fakeEnclave({ respond: (inner) => (inner.path === '/prompt'
      ? [ndjsonHead, '{"complete":true}\n', '']
      : ['{"v":1,"status":404,"headers":[["content-type","application/json"]]}', '{"error":"Not found"}', '']) });
    const sealedEntries: { keyId?: string; ts: number }[] = [];
    for await (const _line of streamSealedNdjson({ ...prompt(), onPromptSealed: (entry) => void sealedEntries.push(entry) }, {}, tee.client())) void _line;
    expect(sealedEntries).toEqual([{ keyId: expect.stringMatching(/^[0-9a-f]+$/), ts: tee.opened[0].ts }]);
    const [entry] = sealedEntries;
    // An app restart: a new client with an empty ledger. The pending request kept the prompt's
    // key_id and ts, so a 404 under that same key proves the prompt never arrived.
    const status = (promptKeyId?: string) =>
      sealedTeeFetch({
        method: 'GET', path: '/prompt/requests/request-1', query: { userId: 'u' }, headers: { 'X-Request-Id': 'read-1' },
        notBefore: entry.ts, promptKeyId,
      }, tee.client());
    await expect(status(entry.keyId)).resolves.toMatchObject({ status: 404, sameKeyAsPrompt: true });
    expect(tee.opened[tee.opened.length - 1].ts).toBeGreaterThanOrEqual(entry.ts);
    await expect(status()).resolves.toMatchObject({ status: 404, sameKeyAsPrompt: false });
    await expect(status('00'.repeat(16))).resolves.toMatchObject({ status: 404, sameKeyAsPrompt: false });
    // Under another enclave key, the stored key_id proves nothing.
    tee.rotateKey();
    await expect(status(entry.keyId)).resolves.toMatchObject({ status: 404, sameKeyAsPrompt: false });
  });

  it('reports no key_id once a 412 made it seal the prompt under a second key, and trusts no 404 for it', async () => {
    const tee = fakeEnclave({ respond: (inner) => (inner.path === '/prompt'
      ? [ndjsonHead, '{"complete":true}\n', '']
      : ['{"v":1,"status":404,"headers":[["content-type","application/json"]]}', '{"error":"Not found"}', '']) });
    const client = tee.client();
    const status = (id: string) =>
      sealedTeeFetch({ method: 'GET', path: `/prompt/requests/${id}`, query: { userId: 'u' }, headers: { 'X-Request-Id': 'read-0' } }, client);
    // Attest once, then the enclave restarts under a new key and refuses the old one (412).
    await status('x');
    tee.rotateKey();
    const sealedEntries: { keyId?: string; ts: number }[] = [];
    for await (const _line of streamSealedNdjson({ ...prompt(), onPromptSealed: (entry) => void sealedEntries.push(entry) }, {}, client)) void _line;
    expect(sealedEntries).toEqual([
      { keyId: expect.stringMatching(/^[0-9a-f]+$/), ts: tee.opened.at(-1)!.ts },
      { keyId: undefined, ts: tee.opened.at(-1)!.ts },
    ]);
    // The first enclave may have run it: whoever routes the requests can forge the 412.
    await expect(status('request-1')).resolves.toMatchObject({ status: 404, sameKeyAsPrompt: false });
  });

  it('yields lines across frame and chunk boundaries', async () => {
    const tee = fakeEnclave({ respond: () => [ndjsonHead, '{"w":["Hel', 'lo"]}\n{"w":[" wörld"]}\n{"complete":true', '}\n', ''] });
    tee.control.splitEvery = 7;
    const { items, error } = await collect(streamSealedNdjson(prompt(), {}, tee.client()));
    expect(error).toBeNull();
    expect(items).toEqual([{ w: ['Hello'] }, { w: [' wörld'] }, { complete: true }]);
    expect(tee.inners[0].headers).toContainEqual(['accept', 'application/x-ndjson']);
  });

  it('maps authenticated inner HTTP errors to NdjsonHttpError', async () => {
    const tee = fakeEnclave({ respond: () => ['{"v":1,"status":402,"headers":[["content-type","application/json"]]}', '{"code":"SUBSCRIPTION_REQUIRED","subscription_required":true}', ''] });
    const { error } = await collect(streamSealedNdjson(prompt(), {}, tee.client()));
    expect(error).toMatchObject({ name: 'NdjsonHttpError', status: 402, code: 'SUBSCRIPTION_REQUIRED', subscriptionRequired: true });
  });

  it('acts on SEALED_REPLAY only inside a sealed response', async () => {
    const sealed = fakeEnclave({ respond: () => ['{"v":1,"status":409,"headers":[["content-type","application/json"]]}', '{"code":"SEALED_REPLAY"}', ''] });
    const replayed = await collect(streamSealedNdjson(prompt(), {}, sealed.client()));
    expect(replayed.error).toBeInstanceOf(SealedReplayError);
    expect(isSealedReplayError(replayed.error)).toBe(true);
    expect(sealedPosts(sealed.calls)).toBe(1);

    // A plaintext 409 is unauthenticated: an ordinary failure with an unknown outcome.
    const forged = fakeEnclave();
    forged.control.plain409 = true;
    const { error } = await collect(streamSealedNdjson(prompt(), {}, forged.client()));
    expect(isSealedReplayError(error)).toBe(false);
    expect(isSealedOutcomeUnknown(error)).toBe(true);
    expect(error).toMatchObject({ status: 409, plaintextCode: 'SEALED_REPLAY' });
    expect((error as { code?: unknown }).code).toBeUndefined();
    // A sealed replay is itself an unknown outcome: SealedReplayError is a subclass.
    expect(isSealedOutcomeUnknown(replayed.error)).toBe(true);
  });

  it('treats a sealed 409 REQUEST_ABANDONED as the enclave\'s answer, and a plaintext one as an unknown outcome', async () => {
    const sealed = fakeEnclave({ respond: () => ['{"v":1,"status":409,"headers":[["content-type","application/json"]]}', '{"error":"Abandoned","code":"REQUEST_ABANDONED"}', ''] });
    const { error } = await collect(streamSealedNdjson(prompt(), {}, sealed.client()));
    expect(error).toMatchObject({ name: 'NdjsonHttpError', status: 409, code: 'REQUEST_ABANDONED' });
    expect(isSealedOutcomeUnknown(error)).toBe(false);

    const forged = fakeEnclave();
    forged.control.status = 409;
    forged.control.errorBody = '{"code":"REQUEST_ABANDONED"}';
    const plaintext = (await collect(streamSealedNdjson(prompt(), {}, forged.client()))).error;
    expect(isSealedOutcomeUnknown(plaintext)).toBe(true);
    expect(plaintext).toMatchObject({ status: 409, plaintextCode: 'REQUEST_ABANDONED' });
    expect((plaintext as { code?: unknown }).code).toBeUndefined();
  });

  it('reports an unknown outcome for a reply cut before the head, a lost connection or a plaintext error', async () => {
    const cut = fakeEnclave();
    cut.control.cutAt = 40;
    expect(isSealedOutcomeUnknown((await collect(streamSealedNdjson(prompt(), {}, cut.client()))).error)).toBe(true);

    const lost = fakeEnclave();
    const client = lost.client();
    await client.attest();
    lost.fetch.mockImplementationOnce(async () => {
      throw new TypeError('Network request failed');
    });
    const lostError = (await collect(streamSealedNdjson(prompt(), {}, client))).error;
    expect(lostError).toBeInstanceOf(SealedOutcomeUnknownError);
    expect((lostError as { cause?: unknown }).cause).toBeInstanceOf(TypeError);

    const refused = fakeEnclave();
    refused.control.status = 503;
    expect(isSealedOutcomeUnknown((await collect(streamSealedNdjson(prompt(), {}, refused.client()))).error)).toBe(true);
  });

  it('treats a reply that ends before its final frame as an unknown outcome after the text shown', async () => {
    const tee = fakeEnclave({ respond: () => [ndjsonHead, '{"w":["Hello"]}\n', '{"w":[" there"]}\n', ''] });
    tee.control.truncate = true;
    const { items, error } = await collect(streamSealedNdjson(prompt(), {}, tee.client()));
    expect(items).toEqual([{ w: ['Hello'] }, { w: [' there'] }]);
    expect(error).toBeInstanceOf(SealedOutcomeUnknownError);
  });

  it('lets a reader stop after the authenticated completion line without the final frame', async () => {
    const tee = fakeEnclave({ respond: () => [ndjsonHead, '{"w":["Hello"]}\n', '{"complete":true}\n', ''] });
    tee.control.truncate = true;
    const lines: unknown[] = [];
    for await (const line of streamSealedNdjson(prompt(), {}, tee.client())) {
      lines.push(line);
      if ((line as { complete?: boolean }).complete) break;
    }
    expect(lines).toEqual([{ w: ['Hello'] }, { complete: true }]);
  });

  it('surfaces an abort as AbortError', async () => {
    const tee = fakeEnclave({ respond: () => [ndjsonHead, '{"w":["Hello"]}\n', ''] });
    tee.control.truncate = true;
    tee.control.hang = true;
    const controller = new AbortController();
    const stream = streamSealedNdjson(prompt(controller.signal), {}, tee.client());
    await expect(stream.next()).resolves.toEqual({ done: false, value: { w: ['Hello'] } });
    const pending = stream.next();
    controller.abort();
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
  });
});

describe('verified-only previews', () => {
  const saved = { required: process.env.EXPO_PUBLIC_REQUIRE_VERIFIED_INFERENCE, signers: process.env.EXPO_PUBLIC_PRYV_SEALED_SIGNERS };
  const originalFetch = global.fetch;
  afterEach(() => {
    setSealedClient(null);
    global.fetch = originalFetch;
    for (const [name, value] of [['EXPO_PUBLIC_REQUIRE_VERIFIED_INFERENCE', saved.required], ['EXPO_PUBLIC_PRYV_SEALED_SIGNERS', saved.signers]] as const) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  });

  it('sends the preview through the sealed channel and never calls fetch', async () => {
    const draft: PiiPreviewRequest = {
      message: { id: 'm', role: 'user', createdAt: 1, content: 'synthetic' },
      modelId: 'gpt-6.2-sol', provider: 'openai', userId: 'account', chatId: 'chat',
      encryptedChatV2: true, noSave: true, privacyMode: 'confidential_compute',
      walletAddress: '0xabc', authMessage: 'Pryv TEE | action=pii_preview | nonce=n | ts=t', signature: '0xsig',
    };
    const tee = fakeEnclave({
      respond: () => [
        '{"v":1,"status":200,"headers":[["content-type","application/json"]]}',
        JSON.stringify({
          preview: { model_id: draft.modelId, provider: draft.provider, clean_prompt: 'synthetic' },
          draft_digest: 'a'.repeat(64), stateless: true, encrypted_chat_v2: true,
          preview_digest_supported: true, preview_receipt: `v1.preview.1.${'a'.repeat(64)}`,
        }),
        '',
      ],
    });
    setSealedClient(tee.client());
    process.env.EXPO_PUBLIC_REQUIRE_VERIFIED_INFERENCE = 'true';
    process.env.EXPO_PUBLIC_PRYV_SEALED_SIGNERS = '{"configured":true}';
    global.fetch = jest.fn() as typeof global.fetch;
    const result = await piiPreview(draft, { requestId: 'req-9' });
    expect(result.draftDigest).toBe('a'.repeat(64));
    expect(global.fetch).not.toHaveBeenCalled();
    expect(tee.inners[0]).toMatchObject({ method: 'POST', path: '/pii/preview' });
    expect(JSON.parse(tee.inners[0].body)).toMatchObject({ walletAddress: '0xabc', privacyMode: 'confidential_compute', noSave: true });
    expect(tee.inners[0].headers).toContainEqual(['x-request-id', 'req-9']);
  });

  it('refuses verified-only payloads without encrypted chat and noSave', async () => {
    process.env.EXPO_PUBLIC_REQUIRE_VERIFIED_INFERENCE = 'true';
    process.env.EXPO_PUBLIC_PRYV_SEALED_SIGNERS = '{"configured":true}';
    global.fetch = jest.fn() as typeof global.fetch;
    const draft = {
      message: { id: 'm', role: 'user' as const, createdAt: 1, content: 'synthetic' },
      modelId: 'gpt-6.2-sol', provider: 'openai', userId: 'account', chatId: 'chat',
      encryptedChatV2: false, noSave: false, privacyMode: 'confidential_compute' as const,
      walletAddress: '0xabc', authMessage: 'm', signature: 's',
    };
    await expect(piiPreview(draft)).rejects.toThrow(/requires encrypted chat/);
    expect(global.fetch).not.toHaveBeenCalled();
  });
});
