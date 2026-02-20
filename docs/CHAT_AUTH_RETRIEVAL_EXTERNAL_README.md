# Chat Auth + Retrieval (Standalone Reference)

This document is a self-contained reference for implementing:

1. Wallet-based auth (`userHash` bootstrap via signed message)
2. Chat history retrieval (`/chat-history`)
3. Single chat retrieval (`/chat`)
4. Prompt send + async-safe reconcile (`/prompt` + polling)

Use this if someone does not have access to the original repository.

## 1. Core Architecture

- Frontend derives a deterministic user identity hash (`userHash`) from a wallet signature via `/user-hash`.
- Frontend uses that hash as:
  - `userHash` for `/user`
  - `userId` for `/chat-history`, `/chat`, and `/prompt`
- Every protected request is signed with a fresh auth message:
  - `Pryv TEE | action=<action> | nonce=<uuid> | ts=<iso8601>`
- Signed headers:
  - `x-wallet-address`
  - `x-auth-message`
  - `x-auth-sig`

## 2. Required Environment Variables

```bash
EXPO_PUBLIC_TEE_ENCLAVE_URL=https://your-api.example.com
EXPO_PUBLIC_ALLOW_LEGACY_AUTH_QUERY=false
```

- `EXPO_PUBLIC_ALLOW_LEGACY_AUTH_QUERY=true` is optional compatibility mode that also puts auth fields in query params.

## 3. Shared API/Auth Utilities

```ts
// constants/api.ts
export const TEE_ENCLAVE_URL = process.env.EXPO_PUBLIC_TEE_ENCLAVE_URL
  ? process.env.EXPO_PUBLIC_TEE_ENCLAVE_URL.replace(/\/+$/, '')
  : undefined;

export const buildTeeEnclaveUrl = (path: string): string | undefined => {
  if (!TEE_ENCLAVE_URL) return undefined;
  const normalizedPath = path.startsWith('/') ? path.slice(1) : path;
  return `${TEE_ENCLAVE_URL}/${normalizedPath}`;
};
```

```ts
// utils/api.ts
export function buildWalletAuthHeaders(
  walletAddress: string,
  authMessage: string,
  signature: string
): HeadersInit {
  return {
    'x-wallet-address': walletAddress.trim().toLowerCase(),
    'x-auth-message': authMessage,
    'x-auth-sig': signature,
  };
}

export const ALLOW_LEGACY_AUTH_QUERY =
  (process.env.EXPO_PUBLIC_ALLOW_LEGACY_AUTH_QUERY || '').toLowerCase() === 'true';

export function buildAuthMessage(action: string): string {
  const nonce = crypto.randomUUID();
  const ts = new Date().toISOString();
  return `Pryv TEE | action=${action} | nonce=${nonce} | ts=${ts}`;
}

export function isValidUserHash(hash: string): boolean {
  return /^[a-fA-F0-9]{64}$/.test(hash || '');
}
```

## 4. Wallet Auth Bootstrap (`userHash`)

This flow runs once wallet is connected.

```ts
// Account bootstrap (simplified)
const userHashMessage = buildAuthMessage('user_hash');
const signature = await account.signMessage({ message: userHashMessage });

const baseUrl = buildTeeEnclaveUrl('/user-hash');
if (!baseUrl) throw new Error('TEE URL missing');

const requestUrl = new URL(baseUrl);
if (ALLOW_LEGACY_AUTH_QUERY) {
  requestUrl.searchParams.set('walletAddress', account.address);
  requestUrl.searchParams.set('message', userHashMessage);
  requestUrl.searchParams.set('signature', signature);
}

const res = await fetch(requestUrl.toString(), {
  method: 'GET',
  headers: {
    ...(buildWalletAuthHeaders(account.address, userHashMessage, signature) as Record<string, string>),
    Accept: 'application/json',
  },
});

const text = await res.text();
if (!res.ok) throw new Error(`Backend returned status ${res.status}`);

const data = JSON.parse(text);
if (!data.userHash || !isValidUserHash(data.userHash)) {
  throw new Error('Invalid userHash response');
}

// cache and store in app state
setUserHash(data.userHash);
```

### Fetch user profile (after hash exists)

```ts
const authMessage = buildAuthMessage('user_read');
const signature = await account.signMessage({ message: authMessage });

const baseUrl = buildTeeEnclaveUrl(`/user?userHash=${encodeURIComponent(userHash)}`);
if (!baseUrl) throw new Error('TEE URL missing');

const requestUrl = new URL(baseUrl);
if (ALLOW_LEGACY_AUTH_QUERY) {
  requestUrl.searchParams.set('walletAddress', account.address);
  requestUrl.searchParams.set('message', authMessage);
  requestUrl.searchParams.set('signature', signature);
}

const res = await fetch(requestUrl.toString(), {
  method: 'GET',
  headers: {
    ...(buildWalletAuthHeaders(account.address, authMessage, signature) as Record<string, string>),
    'Content-Type': 'application/json',
  },
});

if (!res.ok) throw new Error(`Failed to fetch user (${res.status})`);
const data = JSON.parse(await res.text());
setUser(data.user);
```

## 5. Chat History Prefetch at App Level

```tsx
// ChatHistoryProvider (simplified)
const { userHash, isAuthenticated, account } = useAccount();

const signHistoryMessage = useCallback((message: string) => {
  if (!account) throw new Error('Wallet not connected');
  return account.signMessage({ message });
}, [account]);

const chatHistoryData = useChatHistory(userHash || undefined, {
  walletAddress: account?.address,
  signMessage: signHistoryMessage,
});

useEffect(() => {
  if (isAuthenticated && userHash) {
    chatHistoryData.fetchChatHistory(userHash);
  }
}, [isAuthenticated, userHash]);
```

## 6. Fetching Chat History (`/chat-history`)

```ts
// useChatHistory.fetchChatHistory (simplified)
async function fetchChatHistory(uid: string) {
  const url = buildTeeEnclaveUrl('/chat-history');
  if (!url) throw new Error('TEE URL not configured');
  if (!walletAddress) throw new Error('Wallet address missing');
  if (!signMessage) throw new Error('Signer missing');

  const authMessage = buildAuthMessage('chat_history_read');
  const signature = await signMessage(authMessage);

  const requestUrl = new URL(url);
  requestUrl.searchParams.set('userId', uid); // uid is the userHash value
  if (ALLOW_LEGACY_AUTH_QUERY) {
    requestUrl.searchParams.set('walletAddress', walletAddress);
    requestUrl.searchParams.set('message', authMessage);
    requestUrl.searchParams.set('signature', signature);
  }

  const res = await fetch(requestUrl.toString(), {
    method: 'GET',
    headers: {
      'Content-Type': 'application/json',
      ...(buildWalletAuthHeaders(walletAddress, authMessage, signature) as Record<string, string>),
    },
  });

  if (!res.ok) throw new Error(`Failed to load chat history (${res.status})`);
  const data = JSON.parse(await res.text());
  const historyArray = Array.isArray(data) ? data : [];
  setChatHistory(historyArray);
}
```

## 7. Fetching a Single Chat (`/chat`)

```ts
// useChatHistory.fetchChat (simplified)
async function fetchChat(uid: string, chatId: string) {
  const url = buildTeeEnclaveUrl('/chat');
  if (!url) throw new Error('TEE URL not configured');
  if (!walletAddress) throw new Error('Wallet address missing');
  if (!signMessage) throw new Error('Signer missing');

  const authMessage = buildAuthMessage('chat_read');
  const signature = await signMessage(authMessage);

  const requestUrl = new URL(url);
  requestUrl.searchParams.set('userId', uid);  // uid is userHash
  requestUrl.searchParams.set('chatId', chatId);
  if (ALLOW_LEGACY_AUTH_QUERY) {
    requestUrl.searchParams.set('walletAddress', walletAddress);
    requestUrl.searchParams.set('message', authMessage);
    requestUrl.searchParams.set('signature', signature);
  }

  const res = await fetch(requestUrl.toString(), {
    method: 'GET',
    headers: {
      'Content-Type': 'application/json',
      ...(buildWalletAuthHeaders(walletAddress, authMessage, signature) as Record<string, string>),
    },
  });

  if (!res.ok) throw new Error(`Failed to load chat (${res.status})`);
  return JSON.parse(await res.text());
}
```

## 8. Sending Prompt (`/prompt`) with Signed Auth

```ts
// useChat.sendPromptRequest (simplified)
const promptUrl = buildTeeEnclaveUrl('/prompt');
if (!promptUrl) throw new Error('TEE URL not configured');
if (!walletAddress) throw new Error('walletAddress missing');
if (!signMessage) throw new Error('signMessage missing');

const authMessage = buildAuthMessage('prompt');
const signature = await signMessage(authMessage);

const headers: Record<string, string> = {
  'Content-Type': 'application/json',
  'X-Request-Id': requestId,
  ...(buildWalletAuthHeaders(walletAddress, authMessage, signature) as Record<string, string>),
};

if (preferAsync) {
  headers['Prefer'] = 'respond-async';
}

const body = JSON.stringify({
  userId,        // this is userHash
  chatId,
  modelId,
  message,
  walletAddress,
  authMessage,
  signature,
});

const promptRequestUrl = new URL(promptUrl);
if (ALLOW_LEGACY_AUTH_QUERY) {
  promptRequestUrl.searchParams.set('walletAddress', walletAddress);
  promptRequestUrl.searchParams.set('authMessage', authMessage);
  promptRequestUrl.searchParams.set('message', authMessage);
  promptRequestUrl.searchParams.set('signature', signature);
}

// Stream NDJSON response
for await (const obj of streamNdjson(promptRequestUrl.toString(), {
  method: 'POST',
  headers,
  body,
  signal: abortController.signal,
})) {
  if (obj.w) {
    // token chunk
  } else if (obj.accepted === true) {
    // async mode accepted (job-backed); reconcile via /chat polling
  } else if (obj.complete) {
    // final assistant payload
  } else if (obj.error) {
    throw new Error(obj.error);
  }
}
```

## 9. Chat Screen Retrieval + Reconcile Logic

### Select chat directly

```ts
async function handleSelectChat(selectedChatId: string) {
  if (!userHash) return;
  const chatData = await fetchChat(userHash, selectedChatId);
  const formattedMessages = mapApiMessages(chatData);
  if (formattedMessages.length > 0) {
    loadChat(selectedChatId, formattedMessages);
    syncHistoryWithMessages(selectedChatId, formattedMessages, chatData?.title);
  }
}
```

### Foreground/background reconcile

```ts
async function reconcileChatAfterResume() {
  if (!userHash || !chatId) return;

  const startedAt = Date.now();
  const maxWaitMs = 240_000;

  while (Date.now() - startedAt < maxWaitMs) {
    const chatData = await fetchChat(userHash, chatId);
    if (!chatData?.messages?.length) {
      await sleep(1500);
      continue;
    }

    const hasAssistant = chatData.messages.some(
      (m: any) => m.role === 'assistant' && typeof m.content === 'string' && m.content.trim().length > 0
    );
    if (!hasAssistant) {
      await sleep(2000);
      continue;
    }

    const formattedMessages = mapApiMessages(chatData);
    loadChat(chatId, formattedMessages);
    await refreshHistory();
    return;
  }
}
```

## 10. Reference Backend (Chat Routes)

The minimal backend needed by this flow:

```ts
// GET /chat-history
router.get('/chat-history', async (req, res) => {
  const userId = String(req.query.userId ?? '').trim();
  if (!userId) return res.status(400).json({ error: 'userId is required' });
  const chats = await listChats(userId);
  res.json(chats);
});

// GET /chat
router.get('/chat', async (req, res) => {
  const userId = String(req.query.userId ?? '').trim();
  const chatId = String(req.query.chatId ?? '').trim();
  if (!userId || !chatId) return res.status(400).json({ error: 'userId and chatId are required' });

  const chat = await getChat(userId, chatId);
  if (!chat) return res.status(404).json({ error: 'chat not found' });

  res.json({
    messages: chat.messages,
    piiParameters: chat.piiParameters ?? {},
    title: chat.title,
    createdAt: chat.createdAt,
    updatedAt: chat.updatedAt,
  });
});
```

```ts
// POST /prompt (job-backed, disconnect-safe)
router.post('/prompt', async (req, res) => {
  const payload = PromptRequestSchema.parse(req.body);
  const { userId, chatId } = payload;

  // persist user message first
  if (payload.message?.id) {
    await appendMessage(userId, chatId, {
      id: payload.message.id,
      role: 'user',
      content: String(payload.message?.content ?? '').trim(),
      createdAt: payload.message?.createdAt || Date.now(),
    });
  }

  const job = await createJob({ requestId: requireRequestId(req.headers), userId, chatId });
  void runJob(job, payload); // do not tie job lifetime to client socket

  const prefer = String(req.headers['prefer'] || '').toLowerCase();
  const noStream = prefer.includes('respond-async');
  if (noStream) {
    return res.status(202).json({
      accepted: true,
      requestId: job.requestId,
      jobId: job.id,
      chatId,
      assistantMessageId: job.assistantMessageId,
    });
  }

  // else stream NDJSON tokens/events...
});
```

## 11. Production-Grade Signature Verification (Backend)

For production, verify wallet signatures server-side for every protected route.

```ts
import { verifyMessage } from 'viem';
import type { Address, Hex } from 'viem';

async function assertWalletAuth(req: any) {
  const walletAddress =
    String(req.headers['x-wallet-address'] || req.query.walletAddress || '').trim().toLowerCase();
  const message =
    String(req.headers['x-auth-message'] || req.query.message || '').trim();
  const signature =
    String(req.headers['x-auth-sig'] || req.query.signature || '').trim();

  if (!walletAddress || !message || !signature) {
    throw new Error('Missing wallet auth fields');
  }

  const isValid = await verifyMessage({
    address: walletAddress as Address,
    message,
    signature: signature as Hex,
  });

  if (!isValid) {
    throw new Error('Invalid signature');
  }

  return { walletAddress, message };
}
```

## 12. Important Naming Detail (`userHash` vs `userId`)

- `/user-hash` returns `{ userHash: "<64-hex>" }`
- `/user` expects query `userHash=<64-hex>`
- `/chat-history`, `/chat`, `/prompt` use parameter name `userId`, but the value is still that same `userHash`

## 13. Known Gap in the Reference Backend

The reference chat backend can serve `/chat-history` and `/chat`, but it does not enforce wallet signature verification by default. Add auth middleware (like `assertWalletAuth`) before treating it as production-secure.

## 14. End-to-End Call Sequence

1. Connect wallet
2. Sign `action=user_hash` -> `GET /user-hash` -> store `userHash`
3. Sign `action=user_read` -> `GET /user?userHash=...`
4. Prefetch chats: sign `action=chat_history_read` -> `GET /chat-history?userId=<userHash>`
5. Open chat: sign `action=chat_read` -> `GET /chat?userId=<userHash>&chatId=...`
6. Send prompt: sign `action=prompt` -> `POST /prompt`
7. If async accepted, poll `GET /chat` until assistant message appears

---

If you want, I can also generate:

1. A backend-only README (Express + viem, fully copy-paste runnable)
2. A frontend-only README (React Native hooks/providers only)
3. A sequence diagram (Mermaid) for this exact flow
