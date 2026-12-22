import { p384 } from '@noble/curves/nist.js';
import { secp256k1 } from '@noble/curves/secp256k1.js';
import { hexToBytes } from '@noble/hashes/utils';
import { ml_kem768_x25519 } from '@noble/post-quantum/hybrid.js';
import { ml_dsa65 } from '@noble/post-quantum/ml-dsa.js';
import accountKeyVectors from '@/__tests__/fixtures/account-keys-v1-vectors.json';
import nitroDocuments from '@/__tests__/fixtures/nitro-documents.json';
import sealedVectors from '@/__tests__/fixtures/sealed-v1-vectors.json';
import { DEFAULT_MODEL, getModel } from '@/constants/models';
import {
  formatRecoveryKey,
  bindAuthMessageToBody,
  migrateToAccountKey,
  prepareAccountKeySetup,
  retireWalletKey,
  unlockAccountKey,
  type DeviceKeyStore,
} from '@/lib/chat/accountKeys';
import { signerFromPrivateKey } from '@/lib/auth/deviceSigner';
import { accountKeyTransport, walletWrapKeyFor, type AccountKeyIdentity } from '@/lib/chat/accountKeysClient';
import {
  decryptChatDocument,
  decryptChatHistoryDocument,
  encryptChatDocument,
  encryptChatHistoryDocument,
  type AccountKeyMaterial,
  type ChatKeyring,
  type EncryptedChatDocumentV2,
  type PlainChatDocumentV2,
  type PlainChatHistoryDocumentV2,
} from '@/lib/chat/encryptedV2';
import { createPromptResultEncryption } from '@/lib/chat/encryptedV2';
import { normalizePiiPreviewResponse } from '@/lib/pii/client';
import { assertPreviewBinding } from '@/lib/pii/inferencePolicy';
import type { PromptRequestBase } from '@/lib/pii/types';
import { fromBase64 } from '@/lib/sealed/bytes';
import { AWS_NITRO_ROOT_G1, verifyNitroDocument } from '@/lib/sealed/nitro';
import { type AcceptedPolicy, parseSigners } from '@/lib/sealed/policy';
import { checkVectors, type Vectors } from '@/lib/sealed/vectors';
import {
  createSealedClient,
  SEALED_BODY_LIMIT,
  sealedTeeFetch,
  streamSealedNdjson,
  type SealedClient,
  type SealedFetch,
} from '@/lib/sealedTransport';
import { buildAuthMessage, buildWalletAuthHeaders, generateUuid } from '@/utils/api';

// Checks for the development-only self-test screen. A check throws on failure, throws
// SkippedCheck when it cannot run, and may return a short detail. Results go to a local harness:
// never return secrets.
export type SelfTestContext = {
  // Base URL of the local TEE dev server (pryv-tee scripts/dev/sealed_local_server.py).
  teeUrl?: string;
  // Shared between the checks of one run.
  shared: Map<string, unknown>;
  // Injected by tests; expo/fetch and the global fetch on device.
  sealedFetch?: SealedFetch;
  fetch?: typeof fetch;
};
export type SelfTestCheck = { name: string; run: (context: SelfTestContext) => Promise<string | void> };

// The self-test only talks to loopback, RFC 1918 and link-local hosts.
export function isLocalDevUrl(value: string | undefined): value is string {
  if (!value) return false;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  if ((url.protocol !== 'http:' && url.protocol !== 'https:') || url.username || url.password) return false;
  const host = url.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (host === 'localhost' || host === '::1' || /^fe[89ab][0-9a-f]?:/.test(host)) return true;
  const octets = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host)?.slice(1).map(Number);
  if (!octets || octets.some((octet) => octet > 255)) return false;
  const [a, b] = octets;
  return a === 127 || a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254);
}

export class SkippedCheck extends Error {
  constructor(reason: string) {
    super(reason);
    this.name = 'SkippedCheck';
  }
}

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function timed(fn: () => boolean) {
  const started = Date.now();
  assert(fn(), 'result mismatch');
  return `${Date.now() - started} ms`;
}

const message = new TextEncoder().encode('pryv.sealed.v1');

// Account-key vectors: replay the reference client's random draws and compare byte for byte.
function checkAccountKeyVectors() {
  const { inputs } = accountKeyVectors;
  const keyring: ChatKeyring = {
    userHash: inputs.userHash,
    account: { key: hexToBytes(inputs.accountKey), keyEpoch: inputs.keyEpoch, accountKeyId: inputs.accountKeyId },
    writeFormat: 'account',
  };
  const replay = (draws: string[]) => {
    let index = 0;
    return () => hexToBytes(draws[index++]);
  };
  const chat = encryptChatDocument({
    ...(accountKeyVectors.chat.plaintext as PlainChatDocumentV2),
    userWrapKey: keyring,
    random: replay(accountKeyVectors.chat.randomStream),
  });
  assert(JSON.stringify(chat) === JSON.stringify(accountKeyVectors.chat.document), 'chat document differs');
  const history = encryptChatHistoryDocument({
    ...(accountKeyVectors.history.plaintext as PlainChatHistoryDocumentV2),
    userWrapKey: keyring,
    random: replay(accountKeyVectors.history.randomStream),
  });
  assert(JSON.stringify(history) === JSON.stringify(accountKeyVectors.history.document), 'history document differs');
  for (const tampered of accountKeyVectors.tampered) {
    let rejected = false;
    try {
      if (tampered.kind === 'chat') decryptChatDocument(tampered.document as EncryptedChatDocumentV2, keyring, accountKeyVectors.chat.plaintext.chatId);
      else decryptChatHistoryDocument(tampered.document as never, keyring);
    } catch {
      rejected = true;
    }
    assert(rejected, `accepted tampered document: ${tampered.name}`);
  }
}

type DevTee = {
  baseUrl: string;
  client: SealedClient;
  wallet: string;
  userHash: string;
  sign: (message: string) => Promise<string>;
  fetch: typeof fetch;
};

// The dev server's test root and signers come from the same EXPO_PUBLIC_* variables the app uses.
// The accepted-policy state stays in memory, so runs never touch the app's SecureStore record.
async function devTee(context: SelfTestContext): Promise<DevTee> {
  const cached = context.shared.get('tee') as DevTee | undefined;
  if (cached) return cached;
  if (!context.teeUrl) throw new SkippedCheck('Open the self-test with ?tee=<dev TEE URL>.');
  if (!isLocalDevUrl(context.teeUrl)) throw new Error('The dev TEE URL must be a loopback, RFC 1918 or link-local address.');
  const signers = process.env.EXPO_PUBLIC_PRYV_SEALED_SIGNERS;
  const testRoot = process.env.EXPO_PUBLIC_PRYV_SEALED_TEST_ROOT;
  if (!signers || !testRoot) {
    throw new Error('Start Metro with EXPO_PUBLIC_PRYV_SEALED_SIGNERS and EXPO_PUBLIC_PRYV_SEALED_TEST_ROOT from the dev server output.');
  }
  const baseUrl = context.teeUrl.replace(/\/+$/, '');
  let accepted: AcceptedPolicy | null = null;
  const client = createSealedClient({
    baseUrl,
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    fetch: context.sealedFetch ?? (require('expo/fetch') as { fetch: SealedFetch }).fetch,
    signers: parseSigners(signers),
    policy: process.env.EXPO_PUBLIC_PRYV_SEALED_POLICY || null,
    policyUrl: `${baseUrl}/.well-known/pryv-sealed-policy.json`,
    policyStore: { load: () => accepted, save: (next) => { accepted = next; } },
    root: fromBase64(testRoot),
    maxBodyBytes: SEALED_BODY_LIMIT,
  });
  // A throwaway secp256k1 wallet, signing the TEE auth message format the app uses.
  const account = signerFromPrivateKey(secp256k1.utils.randomSecretKey());
  const sign = async (text: string) => account.sign(text);
  const plainFetch = context.fetch ?? fetch;
  const authMessage = buildAuthMessage('user_hash');
  const signature = await sign(authMessage);
  const url = new URL(`${baseUrl}/user-hash`);
  url.searchParams.set('walletAddress', account.address);
  url.searchParams.set('message', authMessage);
  url.searchParams.set('signature', signature);
  const res = await plainFetch(url.toString(), { headers: { Accept: 'application/json' } });
  const body = (await res.json().catch(() => null)) as { user_hash?: string; userHash?: string } | null;
  const userHash = body?.userHash ?? body?.user_hash;
  assert(res.ok && typeof userHash === 'string' && /^[0-9a-f]{64}$/.test(userHash), `GET /user-hash failed (HTTP ${res.status})`);
  const tee = { baseUrl, client, wallet: account.address, userHash, sign, fetch: plainFetch };
  // Verified-only rules: encrypted chat V2 is active before the first prompt.
  const activateBody = JSON.stringify({ userId: userHash });
  const activate = await signedHeaders(tee, 'chat_mode_activate', undefined, activateBody);
  const activated = await plainFetch(`${baseUrl}/v2/chat-mode/activate`, { method: 'POST', headers: activate.headers, body: activateBody });
  assert(activated.ok, `POST /v2/chat-mode/activate failed (HTTP ${activated.status})`);
  context.shared.set('tee', tee);
  return tee;
}

// `boundBody`: for body-bound actions, the exact body bytes the signature covers.
async function signedHeaders(tee: DevTee, action: string, requestId = generateUuid(), boundBody?: string) {
  const authMessage = boundBody === undefined ? buildAuthMessage(action) : bindAuthMessageToBody(buildAuthMessage(action), boundBody);
  const signature = await tee.sign(authMessage);
  return {
    fields: { walletAddress: tee.wallet, authMessage, signature },
    headers: {
      'Content-Type': 'application/json',
      'X-Request-Id': requestId,
      ...(buildWalletAuthHeaders(tee.wallet, authMessage, signature) as Record<string, string>),
    },
  };
}

// The flow verified-only builds use: encrypted chat V2, noSave, a stateless preview whose digest
// and receipt bind the prompt, and an encrypted result.
async function sealedPreview(context: SelfTestContext) {
  const tee = await devTee(context);
  const modelId = DEFAULT_MODEL;
  const draft: PromptRequestBase = {
    message: { id: `self-test-${generateUuid()}`, role: 'user', createdAt: Date.now(), content: 'Self-test from Pryv mobile: my name is Ada Lovelace.' },
    modelId,
    provider: getModel(modelId).provider,
    userId: tee.userHash,
    chatId: `self-test-${generateUuid()}`,
    noSave: true,
    encryptedChatV2: true,
    privacyMode: 'confidential_compute',
  };
  const preview = await signedHeaders(tee, 'pii_preview');
  const previewRes = await sealedTeeFetch(
    { method: 'POST', path: '/pii/preview', headers: preview.headers, body: JSON.stringify({ ...draft, ...preview.fields }) },
    tee.client
  );
  const previewText = await previewRes.text();
  assert(previewRes.ok, `sealed /pii/preview HTTP ${previewRes.status}: ${previewText.slice(0, 200)}`);
  const reviewed = normalizePiiPreviewResponse(JSON.parse(previewText));
  assertPreviewBinding(draft, reviewed);
  context.shared.set('reviewed', { draft, reviewed });
  return `${Object.keys(reviewed.piiParameters).length} redaction(s): ${reviewed.preview.cleanPrompt.slice(0, 60)}`;
}

async function sealedPromptStream(context: SelfTestContext) {
  const tee = await devTee(context);
  const prepared = context.shared.get('reviewed') as { draft: PromptRequestBase; reviewed: ReturnType<typeof normalizePiiPreviewResponse> } | undefined;
  if (!prepared) throw new SkippedCheck('Needs the sealed preview check.');
  const requestId = generateUuid();
  const prompt = await signedHeaders(tee, 'prompt', requestId);
  const body = JSON.stringify({
    ...prepared.draft,
    ...prompt.fields,
    previewDigest: prepared.reviewed.draftDigest,
    previewReceipt: prepared.reviewed.previewReceipt,
    resultEncryption: createPromptResultEncryption(),
  });
  let tokens = 0;
  let text = '';
  let complete = false;
  const started = Date.now();
  for await (const line of streamSealedNdjson({ method: 'POST', path: '/prompt', headers: prompt.headers, body }, { requestId }, tee.client)) {
    if (line.error) throw new Error(`prompt error ${line.code ?? ''}: ${String(line.error).slice(0, 120)}`);
    if (Array.isArray(line.w)) {
      tokens += line.w.length;
      text += line.w.join(' ') + ' ';
    }
    if (line.complete) complete = true;
  }
  assert(complete && tokens > 0, `stream ended without completion (${tokens} tokens)`);
  return `${tokens} tokens in ${Date.now() - started} ms: ${text.trim().slice(0, 60)}`;
}

function memoryDeviceStore(): DeviceKeyStore {
  const records = new Map<string, AccountKeyMaterial>();
  return {
    load: async (userHash) => records.get(userHash) ?? null,
    save: async (userHash, account) => {
      records.set(userHash, { ...account, key: account.key.slice() });
    },
    clear: async (userHash) => {
      records.delete(userHash);
    },
  };
}

// Synthetic chats in the wallet format, then the whole account-key lifecycle (docs/ACCOUNT_KEYS.md).
async function accountKeyLifecycle(context: SelfTestContext) {
  const tee = await devTee(context);
  const identity: AccountKeyIdentity = { walletAddress: tee.wallet, userHash: tee.userHash, signMessage: tee.sign, baseUrl: tee.baseUrl, fetchImpl: tee.fetch };
  const transport = accountKeyTransport(identity);
  const walletWrapKey = await walletWrapKeyFor(identity)();
  const chats: PlainChatDocumentV2[] = [1, 2].map((index) => ({
    chatId: `self-test-chat-${index}-${generateUuid()}`,
    revision: 1,
    createdAt: Date.now(),
    updatedAt: Date.now(),
    parentChatId: null,
    branchedFromMessageId: null,
    messages: [{ id: generateUuid(), role: 'user', createdAt: Date.now(), content: `Synthetic chat ${index}` }],
    piiParameters: {},
  }));
  for (const chat of chats) await transport.putChat(chat.chatId, encryptChatDocument({ ...chat, userWrapKey: walletWrapKey }), 0);
  await transport.putHistory(
    encryptChatHistoryDocument({
      revision: 1,
      createdAt: Date.now(),
      updatedAt: Date.now(),
      items: chats.map((chat) => ({ id: chat.chatId, title: `Synthetic ${chat.chatId.slice(15, 23)}`, createdAt: chat.createdAt, updatedAt: chat.updatedAt, isPinned: false, pinnedAt: null })),
      userWrapKey: walletWrapKey,
    }),
    0
  );

  const setup = prepareAccountKeySetup();
  const recoveryKey = formatRecoveryKey(setup.recoveryKey);
  const committed = await migrateToAccountKey({
    userHash: tee.userHash, transport, walletWrapKey: async () => walletWrapKey, deviceStore: memoryDeviceStore(), setup, confirmation: recoveryKey,
  });
  assert(committed.storageEpoch === 'committed', `expected committed, got ${committed.storageEpoch}`);
  assert(committed.manifest?.wraps.length === 1 && committed.manifest.wraps[0].kind === 'recovery', 'expected exactly one recovery wrap');
  const retired = await retireWalletKey({ userHash: tee.userHash, transport, walletWrapKey: async () => walletWrapKey, recoveryKey });
  assert(retired.storageEpoch === 'retired' && retired.manifest && !retired.manifest.cleanupPending, `expected retired, got ${retired.storageEpoch}`);

  // A new device has no device record. The recovery key alone opens the chats.
  const account = await unlockAccountKey({ userHash: tee.userHash, manifest: retired.manifest, deviceStore: memoryDeviceStore(), recoveryKey: setup.recoveryKey });
  const keyring: ChatKeyring = { userHash: tee.userHash, account, writeFormat: 'account' };
  const archive = await transport.exportIndexed();
  const contents = archive.chats.map(({ chatId, document }) => decryptChatDocument(document, keyring, chatId).messages[0].content).sort();
  assert(JSON.stringify(contents) === JSON.stringify(['Synthetic chat 1', 'Synthetic chat 2']), 'recovered chats differ');
  assert(archive.history && decryptChatHistoryDocument(archive.history.document, keyring).items.length === 2, 'recovered history differs');
  setup.recoveryKey.fill(0);
  walletWrapKey.fill(0);
  return 'created, migrated 2 chats, committed, retired, recovered with the recovery key';
}

export const selfTestChecks: SelfTestCheck[] = [
  {
    name: 'crypto.getRandomValues',
    run: async () => {
      assert(globalThis.crypto.getRandomValues(new Uint8Array(64)).some(Boolean), 'returned zeros');
    },
  },
  {
    // installNativeCrypto installs react-native-quick-crypto as global.crypto. Its 0.7.x
    // getRandomValues ignores byteOffset; lib/crypto/getRandomValues.ts wraps it.
    name: 'crypto.getRandomValues on a subarray',
    run: async () => {
      const bytes = new Uint8Array(64);
      globalThis.crypto.getRandomValues(bytes.subarray(32));
      assert(!bytes.subarray(0, 32).some(Boolean) && bytes.subarray(32).some(Boolean), 'filled the wrong bytes');
    },
  },
  {
    name: 'TextEncoder and streaming TextDecoder',
    run: async () => {
      const bytes = new TextEncoder().encode('pryv 🔐');
      const decoder = new TextDecoder('utf-8', { fatal: true });
      const text = decoder.decode(bytes.subarray(0, 6), { stream: true }) + decoder.decode(bytes.subarray(6));
      assert(text === 'pryv 🔐', 'round trip failed');
    },
  },
  {
    name: 'BigInt',
    run: async () => {
      assert((2n ** 64n - 1n).toString(16) === 'f'.repeat(16), 'arithmetic failed');
    },
  },
  {
    name: 'ReadableStream',
    run: async () => {
      assert(typeof ReadableStream === 'function', 'missing');
    },
  },
  {
    name: 'X-Wing keygen, encapsulate, decapsulate',
    run: async () => timed(() => {
      const keys = ml_kem768_x25519.keygen();
      const { cipherText, sharedSecret } = ml_kem768_x25519.encapsulate(keys.publicKey);
      const opened = ml_kem768_x25519.decapsulate(cipherText, keys.secretKey);
      return opened.length === 32 && opened.every((byte, i) => byte === sharedSecret[i]);
    }),
  },
  {
    name: 'ML-DSA-65 sign and verify',
    run: async () => timed(() => {
      const keys = ml_dsa65.keygen();
      return ml_dsa65.verify(ml_dsa65.sign(message, keys.secretKey), message, keys.publicKey);
    }),
  },
  {
    name: 'ECDSA P-384 sign and verify',
    run: async () => timed(() => {
      const keys = p384.keygen();
      const signature = p384.sign(message, keys.secretKey, { format: 'der' });
      return p384.verify(signature, message, keys.publicKey, { format: 'der', lowS: false });
    }),
  },
  {
    name: 'Sealed v1 shared vectors',
    run: async () => {
      const started = Date.now();
      checkVectors(sealedVectors as Vectors);
      return `${Date.now() - started} ms`;
    },
  },
  {
    name: 'Account-key v1 vectors',
    run: async () => {
      checkAccountKeyVectors();
    },
  },
  ...nitroDocuments.documents.map(({ name, document, timestamp }) => ({
    name: `Real AWS Nitro document ${name} at its own time`,
    run: async () => {
      const started = Date.now();
      const verified = verifyNitroDocument(fromBase64(document), AWS_NITRO_ROOT_G1, timestamp);
      assert(verified.cabundle.length === 4 && verified.pcrs.size === 16, 'unexpected document contents');
      return `${Date.now() - started} ms`;
    },
  })),
  {
    name: 'Dev TEE: attest and verify (TEST root)',
    run: async (context) => {
      const tee = await devTee(context);
      const started = Date.now();
      const key = await tee.client.attest();
      return `epoch ${key.epoch.slice(0, 8)}, verified in ${Date.now() - started} ms`;
    },
  },
  { name: 'Dev TEE: sealed /pii/preview (encrypted chat, noSave)', run: sealedPreview },
  { name: 'Dev TEE: sealed streamed /prompt', run: sealedPromptStream },
  { name: 'Dev TEE: account-key lifecycle', run: accountKeyLifecycle },
];
