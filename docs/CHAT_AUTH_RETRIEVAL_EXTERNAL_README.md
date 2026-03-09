# Chat Auth and Retrieval Reference

This guide is for backend or integration teams that need the mobile app's current auth and chat contract without reading the full repository.

## Scope

This document covers:

- Wallet-auth bootstrap
- Chat history and single-chat retrieval
- Chat pinning and deletion
- Prompt submission and background-safe reconcile
- Security expectations around signed requests

## Identity model

- The mobile app derives a stable `userHash` from wallet auth.
- That `userHash` is used as:
  - `userHash` on user-profile style routes
  - `userId` on chat and billing routes
- Protected mobile requests should be tied to a fresh signed auth message.

## Signed auth format

Auth messages are generated with:

```ts
buildAuthMessage('action_name')
// Pryv TEE | action=<action> | nonce=<uuid> | ts=<iso8601>
```

Preferred auth transport:

- `x-wallet-address`
- `x-auth-message`
- `x-auth-sig`

Important:

- The app still contains some legacy compatibility paths that can place auth fields in query params or request bodies.
- Backend services should treat signed headers as the canonical auth source.
- If legacy auth is still accepted, keep it temporary and fail closed when signatures are missing or invalid.

## Required frontend bootstrap flow

### 1. User hash bootstrap

The app signs `action=user_hash` and calls:

- `GET /user-hash`

Expected result:

```json
{
  "userHash": "64_hex_chars"
}
```

### 2. User profile fetch

After `userHash` exists, the app signs `action=user_read` and calls:

- `GET /user?userHash=<userHash>`

Expected result:

```json
{
  "user": {
    "id": "userHash-or-backend-id"
  }
}
```

## Chat history contract

### `GET /chat-history`

Query:

- `userId=<userHash>`

Preferred auth action:

- `chat_history_read`

Expected response shape:

```json
[
  {
    "id": "chat_123",
    "title": "Trip planning",
    "updatedAt": 1760000000000,
    "createdAt": 1760000000000,
    "isPinned": true,
    "pinnedAt": 1760000005000
  }
]
```

Client expectations:

- Pinned chats sort ahead of unpinned chats.
- Within each group, most recently updated chats appear first.
- The chat list is refreshed optimistically after pin/unpin and deletions.

### `GET /chat`

Query:

- `userId=<userHash>`
- `chatId=<chatId>`

Preferred auth action:

- `chat_read`

Expected response shape:

```json
{
  "title": "Trip planning",
  "createdAt": 1760000000000,
  "updatedAt": 1760000009000,
  "piiParameters": {
    "<EMAIL_ADDRESS_1>": "alice@example.com"
  },
  "messages": [
    {
      "id": "msg_1",
      "role": "user",
      "content": "hello",
      "createdAt": 1760000000000
    }
  ]
}
```

Client expectations:

- `piiParameters` are cached client-side and used to hydrate redacted content.
- Assistant messages may contain placeholder text that must remain stable across refreshes.

## Chat mutation routes

### Pin and unpin

The mobile app uses:

- `POST /chat-history/pin`
- `POST /chat-history/unpin`

Body:

```json
{
  "userId": "<userHash>",
  "chatId": "<chatId>"
}
```

The current client may also include:

```json
{
  "walletAddress": "0xabc...",
  "authMessage": "...",
  "signature": "..."
}
```

Preferred auth action:

- `chat_history_write`

Expected success response:

```json
{
  "chatId": "chat_123",
  "isPinned": true,
  "pinnedAt": 1760000005000,
  "pinnedCount": 2,
  "maxPinnedChats": 5
}
```

If the backend enforces a pin limit, return a structured error with optional metadata:

```json
{
  "error": "Pin limit reached",
  "code": "PIN_LIMIT_REACHED",
  "maxPinnedChats": 5
}
```

### Delete a single chat

The mobile app sends:

- `DELETE /chat`

Body:

```json
{
  "userId": "<userHash>",
  "chatId": "<chatId>",
  "walletAddress": "0xabc...",
  "authMessage": "...",
  "signature": "..."
}
```

Preferred auth action:

- `chat_delete`

### Delete all chats

The manage screen also supports a full history wipe. If implemented server-side, use a dedicated destructive route and require signed auth.

## Prompt submission

### `POST /prompt`

Core fields the app sends:

```json
{
  "userId": "<userHash>",
  "chatId": "<chatId>",
  "modelId": "gpt-5.4",
  "message": {
    "id": "msg_user_1",
    "role": "user",
    "content": "Prompt text",
    "createdAt": 1760000000000
  }
}
```

Additional fields may include:

- `tools`
- `images`
- `pdfs`
- `piiEntities`
- `skipPiiRedaction`
- `piiConfig`
- `walletAddress`
- `authMessage`
- `signature`

Preferred auth action:

- `prompt`

### Async acceptance

When the app backgrounds or prefers a job-based response, it may send:

- `Prefer: respond-async`

Expected `202` response:

```json
{
  "accepted": true,
  "requestId": "req_123",
  "jobId": "job_123",
  "chatId": "chat_123",
  "assistantMessageId": "msg_assistant_1"
}
```

### Streaming response

The streaming response is NDJSON. Typical events:

```json
{"accepted":true,"jobId":"job_123","assistantMessageId":"msg_assistant_1"}
{"w":["Hello"]}
{"w":[" world"]}
{"complete":true,"assistantMessage":{"id":"msg_assistant_1","content":"Hello world","createdAt":1760000001000}}
```

## Resume and reconcile behavior

When the app returns from the background, it polls `GET /chat` until the persisted assistant message is available.

Backend requirements:

- Persist the user message before generation starts.
- Do not tie the job lifetime to the HTTP stream.
- Persist assistant output independently of client connection state.
- Make `GET /chat` the source of truth for the final assistant content.

## PII-related expectations

If PII approval is enabled, the client may first call:

- `POST /pii/preview`
- `POST /pii/approve`

`GET /chat` should still return stable `piiParameters` for hydration after the message is saved.

## Security notes

- Verify wallet signatures server-side for every protected route.
- Do not rely on `userHash` alone as proof of authority.
- Prefer signed headers over query-auth or body-auth fields.
- If a route receives both header and body/query auth, validate them consistently.

## Minimal route checklist

For the current mobile app, a production backend should implement:

- `GET /user-hash`
- `GET /user`
- `GET /chat-history`
- `GET /chat`
- `POST /chat-history/pin`
- `POST /chat-history/unpin`
- `DELETE /chat`
- `POST /prompt`
- `POST /pii/preview`
- `POST /pii/approve`

## Related docs

- `docs/TEE_BACKEND_README.md`
- `docs/SUBSCRIPTION_REDIRECT_README.md`
- `docs/mobile-security-review-2026-03-05.md`
