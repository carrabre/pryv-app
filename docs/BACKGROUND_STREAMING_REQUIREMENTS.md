# Background streaming requirements (iOS)

## Symptom
- The app backgrounds mid-stream, then on return the client cannot display the assistant response.
- Logs may show:
  - `⏸️ [CHAT SCREEN] App backgrounded during request...`
  - `⏯️ [CHAT SCREEN] Returned to foreground...`
  - `Request aborted`
  - repeated `GET /chat?...` returning only the user message

## Why this happens
iOS may suspend JavaScript and networking while an app is backgrounded. A streaming HTTP connection (NDJSON/XHR) may pause or be terminated. If the backend ties generation lifetime to the streaming connection, generation can be cancelled before a final assistant message is persisted.

## What the backend must do for “continue as normal”
At least one of the following patterns must be implemented server-side:

### Option A: Decouple generation from the stream (recommended)
- `POST /prompt` starts generation and streams tokens *as a transport*, but the generation job continues even if the client disconnects.
- The backend persists the assistant message to chat storage (partial or final) and makes it available via:
  - `GET /chat?userId=...&chatId=...`

This allows the mobile client to **reconcile on resume** by fetching the saved messages.

### Option B: Resume streaming explicitly
- `POST /prompt` returns/streams a `requestId` (or job id).
- The backend supports resuming with a cursor:
  - `GET /prompt/stream?requestId=...&cursor=...` (example)
- The client can reconnect and continue receiving tokens without duplicating work.

### Option C: Pollable job status + final output
- The backend provides:
  - `GET /prompt/status?requestId=...` (progress)
  - `GET /prompt/result?requestId=...` (final output)

## Client behavior expectation
When the app returns to foreground after backgrounding mid-stream:
- If streaming resumes quickly, continue rendering the stream.
- Otherwise, abort any hung stream and reconcile by polling `GET /chat` until an assistant message appears.


