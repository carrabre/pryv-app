# Production iOS Backgrounding Fix (api.pryv.ai)

## Problem statement
On iOS **physical devices**, long-lived streaming HTTP connections (NDJSON/XHR) are frequently paused/terminated when the app backgrounds. If `/prompt` ties generation lifetime to the streaming connection (or only persists the assistant message at the end of the stream), then backgrounding causes:

- the stream to disconnect
- generation to stop/cancel before persistence
- `GET /chat` to return only user messages forever (no assistant message)

The mobile client **already** reconciles on resume by polling `GET /chat`; the missing piece is ensuring the backend persists the assistant message even if the stream disconnects.

## Required backend change (recommended): Option A “decouple generation from stream”
### Core requirement
**Generation must continue after the client disconnects.** The HTTP stream must be treated as a transport only.

### API contract
#### 1) `POST /prompt`
Accepts the current prompt payload used by the mobile app (existing contract). Must also:

- Persist the **user message immediately** to chat storage.
- Create a **durable job** record (or task) with:
  - `jobId`, `requestId`, `userId`, `chatId`, `userMessageId`, `assistantMessageId`, `status`
- Start generation asynchronously (queue/worker), not bound to the request thread.

##### Async mode (strongly recommended)
If request header contains:

- `Prefer: respond-async`

Return quickly without streaming:

- `202 Accepted`
- JSON body:
  - `{"accepted":true,"jobId":"...","assistantMessageId":"...","chatId":"...","requestId":"..."}`

This prevents device-side failures caused by long-lived streams.

##### Streaming mode (optional)
If you keep streaming for foreground UX, you may continue to stream tokens (NDJSON), but:

- disconnect must **not** cancel the job
- job must still persist output to chat storage

#### 2) `GET /chat?userId=...&chatId=...`
Must return persisted messages including the assistant response once available.

## Persistence requirements
To support iOS resume/reconcile, the backend must ensure:

- The **user message** is stored immediately on `POST /prompt`.
- The **assistant message** is stored when generation completes (and ideally incrementally as tokens are generated).
- Storage used by `/prompt` must be the same source of truth served by `GET /chat`.

## Correlation / tracing (highly recommended)
The mobile app sends a request id header:

- `X-Request-Id: <uuid>`

Please propagate this through:

- API logs (`/prompt` accepted, stream disconnected)
- worker logs (job started/completed/failed)
- persistence logs (assistant saved)

This makes it easy to prove whether a request continued after backgrounding.

## Proxy + runtime configuration notes (Caddy + Gunicorn)
Your responses show `server: gunicorn` and `via: Caddy`. Streaming connections can be buffered/terminated unless configured.

Even after implementing async mode, if you keep streaming in foreground:

- **Disable response buffering for `/prompt`**
  - ensure chunked responses flush as they are written
- **Increase timeouts** for `/prompt`
  - upstream read timeout / idle timeout must allow long generations
- Ensure request cancellation/disconnect **does not abort the job**
  - treat disconnect as “stop streaming to client”, not “stop generation”

Exact config depends on your deployment, but the key is: `/prompt` should not be killed by proxy timeouts, and worker execution must be independent.

## Suggested minimal rollout path
1) Implement async acceptance (`Prefer: respond-async`) returning `202` + `jobId`.
2) Ensure worker persists assistant message regardless of client disconnect.
3) Verify device scenario:
   - send prompt
   - immediately background for 30–60s
   - reopen app → it should fetch `/chat` and see the assistant message.
4) Optional: re-enable streaming for foreground UX (with hardened proxy settings).

## How the iOS app behaves
The iOS client will:

- send `Prefer: respond-async` on `POST /prompt` (iOS only)
- if it receives `202` + `jobId`, it will show “Generating…” and poll `GET /chat` until it sees the assistant message
- if streaming works, it will render the stream as usual

This is designed to be backward-compatible: if the server ignores `Prefer`, streaming still works in foreground.


