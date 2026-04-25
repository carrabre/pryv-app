# TEE Backend Contract

This document describes the backend contract the current mobile app expects. It is broader than the reference backend in `backend/` and reflects production-facing routes used by chat, billing, and PII flows.

## Design goals

- Signed mobile requests with wallet-backed auth
- Streaming chat that survives disconnects and backgrounding
- Stable chat retrieval for client-side reconcile
- Subscription status as a backend-owned entitlement decision
- Optional PII preview and approval before send

## Preferred auth transport

Protected requests should use these headers:

- `x-wallet-address`
- `x-auth-message`
- `x-auth-sig`

Important:

- Some client code still includes compatibility auth in query params or request bodies.
- Treat headers as the source of truth.
- Validate wallet signatures server-side on every protected route.

## Core route inventory

### Auth and user

- `GET /user-hash`
- `GET /user`
- `DELETE /account`

### Chat

- `POST /prompt`
- `GET /chat-history`
- `GET /chat`
- `POST /chat-history/pin`
- `POST /chat-history/unpin`
- `DELETE /chat`

### PII

- `POST /pii/preview`
- `POST /pii/approve`

### Billing

- `GET /subscription-status`
- `POST /apple-iap/verify`
- `POST /stripe/create-portal-session`
- `POST /api/mobile/subscribe-simple` if you keep the older Stripe checkout path

### Push

- `POST /user/push-token`

## Prompt route requirements

### `POST /prompt`

The mobile app may send:

```json
{
  "userId": "<userHash>",
  "chatId": "<chatId>",
  "modelId": "gpt-5.5",
  "provider": "openai",
  "message": {
    "id": "<user-message-id>",
    "role": "user",
    "content": "<prompt>",
    "createdAt": 1760000000000
  },
  "tools": ["web_search"],
  "images": [],
  "pdfs": [],
  "piiEntities": ["EMAIL_ADDRESS"],
  "skipPiiRedaction": false,
  "piiConfig": {}
}
```

The request may also include compatibility auth fields in the body:

- `walletAddress`
- `authMessage`
- `signature`

### Required prompt behavior

- Persist the user message immediately.
- Create a durable job record before generation.
- Do not cancel the job when the client disconnects.
- Persist assistant progress independently of the live stream.
- Allow the client to recover final state from `GET /chat`.

### Async acceptance

If the app sends `Prefer: respond-async`, return:

```json
{
  "accepted": true,
  "requestId": "<request-id>",
  "jobId": "<job-id>",
  "chatId": "<chat-id>",
  "assistantMessageId": "<assistant-message-id>"
}
```

### Streaming NDJSON

Typical event sequence:

```json
{"accepted":true,"jobId":"job_1","assistantMessageId":"msg_a"}
{"w":["Hello"]}
{"w":[" world"]}
{"complete":true,"assistantMessage":{"id":"msg_a","content":"Hello world","createdAt":1760000001000}}
```

## Chat retrieval requirements

### `GET /chat-history`

Must accept:

- `userId=<userHash>`

Recommended fields per row:

- `id`
- `title`
- `createdAt`
- `updatedAt`
- `isPinned`
- `pinnedAt`

### `GET /chat`

Must accept:

- `userId=<userHash>`
- `chatId=<chatId>`

Recommended response:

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
      "role": "assistant",
      "content": "Hello",
      "createdAt": 1760000001000
    }
  ]
}
```

## Pinning contract

The chat drawer supports pinning and unpinning.

### `POST /chat-history/pin`
### `POST /chat-history/unpin`

Request body:

```json
{
  "userId": "<userHash>",
  "chatId": "<chatId>"
}
```

Expected success payload:

```json
{
  "chatId": "<chatId>",
  "isPinned": true,
  "pinnedAt": 1760000005000,
  "pinnedCount": 2,
  "maxPinnedChats": 5
}
```

## PII route expectations

### `POST /pii/preview`

Should:

- accept the draft prompt payload
- apply redaction settings
- return a redacted preview
- return stable `piiParameters`
- preserve placeholder consistency across re-preview calls

### `POST /pii/approve`

Should:

- accept the preview draft identifier and digest
- verify the approval attempt
- return an approval token for final prompt submission

## Subscription expectations

The backend is the source of truth for entitlements.

### `GET /subscription-status`

The app expects a normalized payload shaped roughly like:

```json
{
  "has_subscription": true,
  "provider": "apple",
  "tier": "pro",
  "status": "active",
  "current_period_end": 1760009999000,
  "cancel_at_period_end": false,
  "ui_state": "active"
}
```

The frontend normalizes:

- `provider`
- `tier`
- `status`
- `ui_state`
- `current_period_end` / `expires_at`
- cancellation flags

### `POST /apple-iap/verify`

Receives:

- `userId`
- `walletAddress`
- `signedTransaction`
- `productId`
- `appAccountToken`
- optional `environment`

### `POST /stripe/create-portal-session`

Receives:

- `userId`
- `walletAddress`
- `returnUrl`
- signed auth values

Returns:

```json
{
  "url": "https://billing.stripe.com/..."
}
```

## Push token route

### `POST /user/push-token`

Current mobile payload:

```json
{
  "userId": "<userHash>",
  "expoPushToken": "ExponentPushToken[...]"
}
```

Recommendation:

- Require signed auth even if older clients do not.

## Reference backend note

The reference backend in this repo currently implements only a subset of this contract, mainly:

- `GET /health`
- `GET /v1/models`
- `POST /prompt`
- `GET /prompt/jobs/:jobId/stream`
- `GET /chat-history`
- `GET /chat`
- `POST /user/push-token`

It does not implement the full auth, billing, or PII production contract.
