# Reference Backend

This folder contains a lightweight Express backend used for local development and streaming-behavior testing.

## What it is for

Use the reference backend when you want to test:

- prompt streaming
- async acceptance with durable jobs
- chat history retrieval
- reconnect and resume behavior
- supported model metadata

## What it is not

It is not a complete production backend for:

- wallet-auth verification
- user bootstrap
- account deletion
- subscription billing
- Apple IAP verification
- Stripe billing flows
- PII preview or approval
- chat pinning or destructive chat-management endpoints

## Implemented routes

- `GET /health`
- `GET /v1/models`
- `POST /prompt`
- `GET /prompt/jobs/:jobId/stream`
- `GET /chat-history`
- `GET /chat`
- `POST /user/push-token`

## Behavior highlights

### Prompt lifecycle

- User messages are persisted immediately.
- A durable job record is created before generation.
- The job continues even if the streaming client disconnects.
- The client can later reconcile from `GET /chat`.

### Streaming

- `POST /prompt` can stream NDJSON directly.
- If the client sends `Prefer: respond-async`, the backend returns `202 Accepted` with job metadata.
- `GET /prompt/jobs/:jobId/stream` can attach to an existing job stream.

### Models

- `GET /v1/models` returns supported model metadata used by the app.

## Run locally

```bash
cd backend
yarn install
yarn dev
```

## Environment

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `8787` | local server port |
| `LOG_LEVEL` | `info` | log threshold |

## Recommended use

- Use this backend while iterating on mobile chat UX and reconnect logic.
- Point the mobile app at a production-compatible backend for auth, subscriptions, PII, and account lifecycle testing.

## Related docs

- `README.md`
- `docs/TEE_BACKEND_README.md`
- `docs/CHAT_AUTH_RETRIEVAL_EXTERNAL_README.md`
- [Pryv MCP guide](https://platform.pryv.ai/docs/mcp)
