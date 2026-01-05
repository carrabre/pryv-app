## PryvChat backend (reference)

This is a **reference backend** that implements **background-safe chat generation**:

- `POST /prompt` creates a durable job, starts generation asynchronously, and streams NDJSON while connected.
- If the client disconnects (e.g., iOS background), the job **continues** and persists the assistant message.
- `GET /chat` and `GET /chat-history` support the app’s resume/reconcile behavior.

### Run locally

```bash
cd backend
yarn add
yarn dev
```

### Environment

- `PORT` (default `8787`)
- `LOG_LEVEL` (`debug|info|warn|error`, default `info`)


