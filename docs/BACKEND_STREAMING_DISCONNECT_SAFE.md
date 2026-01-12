# Backend implementation note: make streaming `/prompt` disconnect-safe

This doc is meant for the backend repo. It describes how to implement **Option A** fully:

- Keep NDJSON streaming for foreground UX **when possible**
- But make sure **client disconnect/background does not cancel generation**
- Always **persist** output so the mobile app can recover via `GET /chat`

## Problem recap

On iOS devices, when the app backgrounds mid-request, iOS often terminates the streaming XHR connection. If your backend ties generation lifetime to the open socket (or only persists at the end of a successful stream), then backgrounding causes:

- client sees `Network request failed` / XHR `status: 0`
- backend stops work or never persists assistant output
- app polls `GET /chat` and never sees the assistant message

We already confirmed locally that `Prefer: respond-async` returns `202` and persists correctly.
What’s still missing is making the **streaming** path (`POST /prompt` without `Prefer`) behave the same way when the client disconnects.

## Required behavior (streaming path)

For `POST /prompt` (no `Prefer: respond-async`):

1) **Create/persist the job immediately (and the user message)**  
   - Persist the user message right away.
   - Create a durable job record with at least:
     - `jobId`, `requestId`, `userId`, `chatId`, `assistantMessageId`, `status`, timestamps
   - Return/stream a first NDJSON event quickly that includes `jobId` + `assistantMessageId` (optional but useful).

2) **Start generation independently of the response stream**  
   - The generation must not depend on the request handler staying alive.
   - In production, prefer a real queue/worker (Redis queue, Celery, RQ, etc.).
   - If you must do in-process (no new infra), run the generation in a separate thread/task and persist progress frequently.

3) **On client disconnect: stop writing to socket, but job continues**  
   - Treat disconnect as “detach stream subscriber” not “cancel job”.
   - The job continues to completion and persists final output.

4) **Persist assistant output when complete (ideally incrementally)**  
   - Persist partial output as it is generated (recommended). This allows fast recovery and resilience to restarts.
   - Persist final assistant message at completion.
   - Ensure `GET /chat` reads from the same storage.

## Recommended architecture

### A. Job is source of truth; stream is a subscriber

Conceptually:

```mermaid
flowchart TD
  request[POST_/prompt] --> persistUser[Persist_user_message]
  request --> createJob[Create_job_record]
  createJob --> startWorker[Start_generation_job_async]
  request --> streamAttach[Attach_stream_subscriber_to_job_events]
  streamAttach --> client[NDJSON_stream_to_client]
  client -->|disconnect| detach[Detach_subscriber_only]
  startWorker --> persistAssistant[Persist_assistant_output]
  persistAssistant --> chatEndpoint[GET_/chat_returns_persisted_messages]
```

Key rule: **the job continues even if `client` disconnects**.

## Implementation sketch (Python / Flask-style)

Below is framework-agnostic pseudocode; adapt to your codebase.

### 1) `POST /prompt`

```python
@app.post("/prompt")
def prompt():
    request_id = require_request_id(request)
    payload = parse_and_validate(request.json)

    user_id = payload["userId"]
    chat_id = payload["chatId"]
    user_msg = payload["message"]

    # (1) Persist user message immediately
    persist_message(user_id, chat_id, role="user", message=user_msg)

    # (1) Create job record immediately
    job = create_job(
        request_id=request_id,
        user_id=user_id,
        chat_id=chat_id,
        assistant_message_id=generate_id("msg"),
        status="queued",
    )

    # (2) Start generation independently of this response stream
    enqueue_or_start_job(job.id, payload)  # queue/worker recommended

    prefer = (request.headers.get("Prefer") or "").lower()
    if "respond-async" in prefer:
        return jsonify({
            "accepted": True,
            "requestId": request_id,
            "jobId": job.id,
            "chatId": chat_id,
            "assistantMessageId": job.assistant_message_id,
        }), 202

    # Streaming mode: NDJSON transport only
    def generate_ndjson():
        # Send meta first (helps debugging + resume)
        yield json.dumps({
            "accepted": True,
            "requestId": request_id,
            "jobId": job.id,
            "assistantMessageId": job.assistant_message_id,
        }) + "\\n"

        subscriber = attach_job_subscriber(job.id)
        try:
            for event in subscriber.iter_events():
                # If client disconnected, stop yielding, but DO NOT cancel the job.
                if client_disconnected():
                    break
                yield json.dumps(event) + "\\n"
        finally:
            detach_job_subscriber(job.id, subscriber)

    return Response(generate_ndjson(), mimetype="application/x-ndjson")
```

### 2) Job worker (disconnect-safe)

```python
def run_job(job_id: str, payload: dict):
    update_job(job_id, status="running")
    output = ""
    try:
        for token in generate_tokens(payload):
            output += token
            # Persist incrementally (recommended)
            update_job(job_id, output=output)
            emit_job_event(job_id, {"w": [token]})

        # Persist final assistant message to chat storage (critical)
        persist_message(
            user_id=payload["userId"],
            chat_id=payload["chatId"],
            role="assistant",
            message={
                "id": get_job(job_id).assistant_message_id,
                "content": output,
                "createdAt": int(time.time() * 1000),
            },
        )
        update_job(job_id, status="completed", output=output)
        emit_job_event(job_id, {"complete": True})
    except Exception as e:
        update_job(job_id, status="failed", error=str(e))
        emit_job_event(job_id, {"error": "job_failed"})
        raise
```

## Proxy/runtime notes (Gunicorn + reverse proxy)

Even with a disconnect-safe job:

- Your proxy may buffer/timeout streaming. That’s OK as long as the job persists output.
- If you keep streaming:
  - disable buffering for `/prompt`
  - ensure upstream timeouts don’t kill the process holding the job (better: job runs elsewhere)

## Verification (must pass)

### 1) Async accept (must return 202)

```bash
curl -i -X POST "http://127.0.0.1:5001/prompt" \
  -H "Content-Type: application/json" \
  -H "Prefer: respond-async" \
  -H "X-Request-Id: local-test-$(date +%s)" \
  --data "$(python3 - <<'PY'
import json, time
now_ms=int(time.time()*1000)
print(json.dumps({
  "userId":"u-1234567890",
  "chatId":f"chat-{now_ms}",
  "modelId":"gpt-5.2",
  "message":{"id":f"m-{now_ms}","content":"hello","role":"user","createdAt":now_ms}
}))
PY
)"
```

Expected: `HTTP 202` and JSON containing `accepted:true` and `jobId`.

### 2) Disconnect safety for streaming
Start streaming and force a disconnect quickly:

```bash
curl --max-time 0.2 -X POST "http://127.0.0.1:5001/prompt" \
  -H "Content-Type: application/json" \
  -H "X-Request-Id: local-disc-$(date +%s)" \
  --data "$(python3 - <<'PY'
import json, time
now_ms=int(time.time()*1000)
print(json.dumps({
  "userId":"u-1234567890",
  "chatId":f"chat-disc-{now_ms}",
  "modelId":"gpt-5.2",
  "message":{"id":f"m-{now_ms}","content":"disconnect test","role":"user","createdAt":now_ms}
}))
PY
)"
```

Then poll chat until assistant appears:

```bash
curl "http://127.0.0.1:5001/chat?userId=u-1234567890&chatId=chat-disc-REPLACE_ME"
```

Expected: assistant message appears even though the streaming client disconnected.

## Notes / common pitfalls

- **Do not call `abort/cancel` on the job when the client disconnects.**
- If you must use in-process workers, be aware:
  - job will die if the gunicorn worker restarts
  - scaling across multiple workers becomes difficult
  - consider at least Redis queue for production reliability

