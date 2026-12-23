import { decodeUtf8, fromBase64, randomBytes, SealedError, utf8 } from '@/lib/sealed/bytes';
import { answerCases, answerTo, evidenceCases, KEY, NOW, policyCases, signers, TEXT, whole } from '@/lib/sealed/conformance';
import { type AcceptedPolicy, parseSigners, type ReleasePolicy, selectPolicy, verifyPolicy } from '@/lib/sealed/policy';
import { openResponse, sealRequest, verifySealedKey } from '@/lib/sealed/protocol';
import { sealedTeeFetch } from '@/lib/sealedTransport';
import { createSealedClient, SealedOutcomeUnknownError, type SealedFetchResponse } from '@/lib/sealedTransport/client';
import { normalizePromptFailure } from '@/utils/promptFailure';

// The evidence and answers of lib/sealed/conformance.ts, against the verifier and the app's client.
const BASE = 'https://tee.example';
const KEY_ROUTE = `${BASE}/.well-known/pryv-sealed-key`;

const reply = (data: Uint8Array, type: string): SealedFetchResponse => {
  const chunks = [data];
  return {
    status: 200,
    headers: { get: () => type },
    body: {
      getReader: () => ({
        read: async () => ({ done: chunks.length === 0, value: chunks.shift() }),
        cancel: async () => {},
      }),
    },
    text: async () => '',
  };
};

// A client and a server with this evidence. `requests` lists what the client asked for.
function connect({ root, policy, answer }: (typeof evidenceCases)[number], respond = (request: Uint8Array) => whole(answerTo(request))) {
  const requests: string[] = [];
  const clock = { now: NOW };
  const client = createSealedClient({
    baseUrl: BASE,
    signers: parseSigners(signers),
    policy,
    policyStore: { load: () => null, save() {} },
    root,
    maxBodyBytes: 4096,
    now: () => clock.now,
    fetch: async (url, init) => {
      requests.push(url);
      const body = init.body as Uint8Array;
      return url === KEY_ROUTE ? reply(utf8(answer(body)), 'application/json') : reply(respond(body), 'application/pryv-sealed-response');
    },
  });
  const send = async () => {
    const response = await client.send({ method: 'POST', path: '/prompt', query: '', headers: [['x-request-id', 'request-1']], body: utf8('{}') });
    let text = '';
    for await (const part of response.body) text += decodeUtf8(part);
    return text;
  };
  return { client, clock, requests, send };
}

describe('evidence of a server', () => {
  // Checking a policy signature is slow in Jest, so each policy is checked once.
  const policies = new Map<string, ReleasePolicy>();
  const policyOf = (text: string) => {
    const policy = policies.get(text) ?? verifyPolicy(text, parseSigners(signers), NOW);
    policies.set(text, policy);
    return policy;
  };

  it.each(evidenceCases)('$name: $reason', ({ reason, root, policy, answer }) => {
    const nonce = randomBytes(32);
    const { attestation, keyConfig } = JSON.parse(answer(nonce));
    const verify = () => verifySealedKey({
      attestation: fromBase64(attestation), keyConfig: fromBase64(keyConfig), nonce, policy: policyOf(policy), root, now: NOW,
    });
    if (reason === null) expect(verify).not.toThrow();
    else expect(verify).toThrow(expect.objectContaining({ reason }));
  });

  // The whole client, once for each kind of refusal.
  const kinds = [...new Map(evidenceCases.map((evidence) => [evidence.reason, evidence])).values()];
  it.each(kinds)('decides whether a prompt leaves: $reason', async (evidence) => {
    const { requests, send } = connect(evidence);
    if (evidence.reason === null) {
      await expect(send()).resolves.toBe(TEXT.join(''));
      return;
    }
    const error = await send().catch((caught) => caught);
    const message = `The inference service could not be verified (${evidence.reason}). Nothing was sent to it.`;
    expect(error).toMatchObject({ reason: evidence.reason, message });
    expect(normalizePromptFailure({ error }).userMessage).toBe(message);
    expect(requests).toEqual([KEY_ROUTE]);
  });

  it('attests again when the clock is set back to before the verification', async () => {
    const { clock, requests, send } = connect(evidenceCases[0]);
    await send();
    await send();
    expect(requests.filter((url) => url === KEY_ROUTE)).toHaveLength(1);
    clock.now = NOW - 3600_000;
    await expect(send()).rejects.toMatchObject({ reason: 'timestamp' });
  });
});

describe('release policy', () => {
  const cases = policyCases.map(([name, reason, candidates, stored]) => ({ name, reason, candidates, stored }));
  it.each(cases)('$name: $reason', ({ reason, candidates, stored }) => {
    let accepted: AcceptedPolicy | null = stored ? { sequence: stored, sha256: 'a'.repeat(64) } : null;
    const store = { load: () => accepted, save: (next: AcceptedPolicy) => { accepted = next; } };
    const select = () => selectPolicy(candidates, parseSigners(signers), store, NOW);
    if (reason === null) expect(select().releases).toHaveLength(1);
    else expect(select).toThrow(expect.objectContaining({ reason }));
  });
});

describe('answer', () => {
  // Two requests to the same key, and what the client makes of an answer to the first.
  const [request, otherRequest] = [sealRequest(KEY, utf8('{}')), sealRequest(KEY, utf8('{}'))];
  async function read(answer: Uint8Array) {
    let text = '';
    const { body } = await openResponse(request.responseKey, (async function* () { yield answer; })());
    for await (const part of body) text += decodeUtf8(part);
    return text;
  }

  it.each(answerCases)('%s: %s', async (_name, reason, make) => {
    const answer = make(answerTo(request.body), answerTo(otherRequest.body));
    if (reason === null) await expect(read(answer)).resolves.toBe(TEXT.join(''));
    else await expect(read(answer)).rejects.toMatchObject({ reason });
  });

  it('refuses every shorter one', async () => {
    const answer = whole(answerTo(request.body));
    let refused = 0;
    for (let size = 0; size < answer.length; size++) {
      await read(answer.slice(0, size)).catch((error) => {
        if (error instanceof SealedError && error.reason === 'truncated') refused++;
      });
    }
    expect(refused).toBe(answer.length);
  });

  it('does not call a verified server unverified when its answer to a preview breaks off', async () => {
    const { client } = connect(evidenceCases[0], (request) => whole(answerTo(request)).slice(0, -1));
    const preview = sealedTeeFetch({ method: 'POST', path: '/pii/preview', body: '{}' }, client);
    await expect(preview).rejects.toBeInstanceOf(SealedOutcomeUnknownError);
  });
});
