# Backend handoff: iOS background breaks `/prompt` streaming in production

This document explains why the iOS app works in foreground but fails when backgrounded, and what the backend must implement to make production reliable.

## Problem statement

The iOS app currently uses a long-lived HTTP **NDJSON stream** (`POST /prompt`) implemented via **XHR**. On iOS physical devices, when the app backgrounds, iOS may suspend/terminate the JS runtime + networking. If the stream is terminated before the first byte arrives, the client will see:

- `Network request failed` / XHR `onerror` with `status: 0`
- no first token ever arrives (`hadData: false`)

**This is expected iOS behavior** for long-lived streaming connections in background.

If the backend ties “generation lifetime” to the streaming connection (or only persists the assistant message at the end of a successful stream), then backgrounding causes:

- the stream to die client-side
- the server/proxy to treat disconnect as cancellation
- the assistant response to never be persisted
- the app to poll `GET /chat` forever and only see the user message

## Evidence (production)

### Device troubleshooting (iOS production build)
Backgrounded request shows:

- `ndjson.error` with:
  - `kind: "onerror"`
  - `status: 0`
  - `hadData: false`
- `chat.request.exception` with `errorMessage: "Network request failed"`

This indicates the request died **before the first byte/token** arrived.

### Curl evidence: async hint is ignored
Backend currently ignores `Prefer: respond-async` and continues to stream:

- Response: `HTTP/2 200`
- Header: `content-type: application/x-ndjson`
- Body: NDJSON with `w` tokens and `complete`

This means production does **not** currently support an async accept path that would be robust to iOS backgrounding.

## Required backend behavior (minimum viable)

### 1) Implement async accept (`Prefer: respond-async`)
If request header includes:

- `Prefer: respond-async`

Then `POST /prompt` must:

- **Return quickly** (do not hold a stream open)
- Respond:
  - **Status**: `202 Accepted`
  - **Content-Type**: `application/json`
  - **Body** (example):

```json
{
  "accepted": true,
  "requestId": "…",
  "jobId": "…",
  "chatId": "…",
  "assistantMessageId": "…"
}
```

This lets the app background safely and reconcile via `GET /chat`.

### 2) Decouple generation lifetime from the HTTP connection
Whether or not streaming is kept for foreground UX:

- The **job must continue** after client disconnect.
- Client disconnect should mean only: “stop writing to that socket”.
- Disconnect must **not** abort/cancel the generation task.

### 3) Persist user + assistant messages durably
To support resume/reconcile:

- Persist the **user message immediately** on `POST /prompt`
- Persist the **assistant message** when generation completes (and ideally incrementally)
- Ensure `GET /chat?userId=...&chatId=...` reads from the same source-of-truth storage used by the job

### 4) Correlation / tracing (required for production debugging)
The app sends:

- `X-Request-Id: <uuid>`

Backend should propagate this through logs for:

- `/prompt` accepted / request validation
- job created / enqueued
- job started / completed / failed
- assistant persisted
- stream disconnected (optional)

## Python (Gunicorn + Caddy) implementation notes

### Don’t run generation inside the request context
If the process/thread handling the HTTP request is responsible for generation, a disconnect/timeout can terminate work. Instead:

- Enqueue a job (Redis queue, Celery, RQ, Dramatiq, etc.)
- Return `202` immediately (async accept)
- Worker persists output to storage

### If you keep streaming for foreground UX
Streaming can still be useful, but it must be treated as transport-only:

- Ensure proxy buffering is disabled for `/prompt` (Caddy, ingress, CDN, etc.)
- Increase timeouts for upstream reads/idle
- Ensure disconnect does not kill worker/job execution

## Verification checklist

### A) Async accept must return 202
After deploying backend changes, this must return `202` + JSON:

```bash
curl -i -X POST "https://api.pryv.ai/prompt" \
  -H "Content-Type: application/json" \
  -H "Prefer: respond-async" \
  -H "X-Request-Id: diag-curl-test-$(date +%s)" \
  --data "$(python3 - <<'PY'
import json, time
now_ms = int(time.time()*1000)
print(json.dumps({
  "userId":"<valid_userId>",
  "chatId":f"diag-curl-chat-{now_ms}",
  "message":{"id":f"m-{now_ms}","content":"ping","role":"user","createdAt":now_ms},
  "provider":"openai",
  "modelId":"gpt-5.5"
}))
PY
)"
```

Expected:
- `HTTP/2 202`
- JSON body with `accepted:true` and `jobId`

### B) Persistence must work without streaming
Poll until assistant message appears:

```bash
curl -s "https://api.pryv.ai/chat?userId=<valid_userId>&chatId=<chatId>" | head -c 4000
```

Expected:
- eventually includes an assistant message for that chat

### C) Device reproduction
On iOS production build:

1. Send a prompt
2. Immediately background for 15–60s
3. Foreground

Expected:
- App reconciles via `GET /chat` and shows assistant message once persisted

## Why this must be fixed server-side
iOS backgrounding can terminate the client stream before any bytes arrive. The client cannot reliably prevent this. The only robust solution is an async/job-based backend that persists results independently of the streaming connection.
