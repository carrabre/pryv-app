# TEE Backend Contract (Mobile + Streaming Resilience)

This document is the source of truth for the mobile app + TEE backend contract,
covering background-safe streaming and stop-with-partial persistence.

## Goals

- Keep chat generation running when the client backgrounds or disconnects.
- Persist partial assistant text when the user explicitly stops a stream.
- Allow the mobile app to reconcile via `GET /chat` with job-based continuity.

## Required Endpoints

### POST /prompt

Accepts the existing prompt payload and immediately persists the user message.
Creates a durable job record and starts generation asynchronously.

**Headers**
- `X-Request-Id: <uuid>` (required for correlation)
- `Prefer: respond-async` (optional, enables async acceptance)

**Body (JSON)**
```
{
  "userId": "<user-hash>",
  "chatId": "<chat-id>",
  "modelId": "gpt-5.4",
  "provider": "openai",
  "context": "<optional condensed context>",
  "message": {
    "id": "<user-message-id>",
    "role": "user",
    "content": "<prompt text>",
    "createdAt": 1760000000000
  },
  "tools": ["web_search"],
  "images": [{ "url": "data:image/jpeg;base64,...", "detail": "auto" }],
  "pdfs": [{ "base64": "<base64>", "fileName": "doc.pdf" }],
  "noSave": false,
  "skipPiiRedaction": false,
  "piiEntities": ["EMAIL_ADDRESS"],
  "piiConfig": {},
  "walletAddress": "<wallet>",
  "authMessage": "<signed-message>",
  "signature": "<signature>"
}
```

**Async Accepted Response (when `Prefer: respond-async`)**
```
{
  "accepted": true,
  "requestId": "<request-id>",
  "jobId": "<job-id>",
  "chatId": "<chat-id>",
  "assistantMessageId": "<assistant-message-id>"
}
```

**Streaming NDJSON**
```
{"accepted":true,"requestId":"...","jobId":"...","assistantMessageId":"..."}
{"w":["Hello"],"assistantMessageId":"..."}
{"w":[" world"],"assistantMessageId":"..."}
{"complete":true,"assistantMessageId":"...","assistantMessage":{"id":"...","content":"Hello world","createdAt":1760000001000}}
```

### POST /prompt/cancel

Cancels generation while preserving partial output (default behavior for mobile).
Cancel must be idempotent and safe to retry.

**Body (JSON)**
```
{
  "userId": "<user-hash>",
  "walletAddress": "<wallet>",
  "authMessage": "<signed-message>",
  "signature": "<signature>",
  "jobId": "<job-id>",
  "requestId": "<request-id>",
  "assistantMessageId": "<assistant-message-id>",
  "preservePartial": true,
  "reason": "user_stop"
}
```

`jobId` is preferred. If unavailable, backend may resolve by `requestId` (and should be idempotent).

**Expected Behavior**
- Worker checks a cancellation flag between token chunks.
- When `preservePartial=true`, persist the current assistant content and mark as stopped.
- Respond idempotently:
  - `already_completed`
  - `already_stopped`
  - `already_failed`
  - `cancel_acknowledged`

**Optional Terminal Stream Event**
```
{
  "canceled": true,
  "assistantMessageId": "<assistant-message-id>",
  "assistantMessage": {
    "id": "<assistant-message-id>",
    "content": "<partial content>",
    "createdAt": 1760000001000,
    "stoppedEarly": true
  },
  "complete": true
}
```

### GET /chat

Returns persisted messages and PII parameters for the chat.

**Response fields (assistant messages)**
- `stoppedEarly`: boolean
- `stopReason`: string (e.g., `user_stop`)
- `requestId`, `jobId`
- `status`: `running` | `completed` | `stopped` | `failed`

## Persistence Requirements

- Persist the user message immediately on `POST /prompt`.
- Create the assistant message record at job start with `status=running`.
- Update assistant content incrementally during generation.
- On completion: mark `status=completed`.
- On stop: mark `status=stopped`, set `stoppedEarly=true`, and persist partial content.
- A stream disconnect must never cancel the job.

## Correlation Logging

Log with these identifiers at accept/start/first token/disconnect/stop/complete/fail:

- `requestId`
- `jobId`
- `chatId`
- `assistantMessageId`

## Auth Compatibility

Wallet auth fields remain required and unchanged for backward compatibility:
`walletAddress`, `authMessage`, `signature`.

## Notes

- The TEE backend is separate from this repo, but should mirror the contract above.
- `GET /chat` is the client source of truth for reconcile and must reflect terminal states.
