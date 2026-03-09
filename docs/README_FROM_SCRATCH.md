# Build Pryv Mobile From Scratch

This is the shortest practical blueprint for recreating the current architecture without copying the entire app.

## Target product

Build a paid mobile AI chat app with:

- Wallet login
- Signed backend requests
- Streaming chat
- Chat history and pinning
- Attachments
- Optional PII redaction and preview approval
- Apple IAP on iOS and Stripe elsewhere
- Optional speech-to-text

## Suggested build order

### 1. App shell

Create:

- Expo Router app
- provider tree
- theme system
- toast/error/loading primitives

Route skeleton:

- `/login`
- `/chat`
- `/manage`
- `/subscription`
- `/diagnostics`

### 2. Wallet auth and identity

Implement:

- wallet connect UI
- signed message helper
- `GET /user-hash`
- `GET /user`
- persisted session restore

Keep `userHash` as the stable app-side user identifier used across chat and billing routes.

### 3. Chat core

Implement:

- message list
- prompt composer
- message editing
- stop button
- NDJSON parsing
- model capability fallback

Required backend route:

- `POST /prompt`

### 4. Resume-safe generation

Before polishing the chat UI, make the transport resilient:

- persist the user message immediately
- create a durable job
- continue generation after socket disconnect
- let the client reconcile from `GET /chat`

### 5. Chat history

Add:

- `GET /chat-history`
- `GET /chat`
- search
- pin and unpin
- single-chat deletion
- full history deletion from settings

Sort pinned chats before recent unpinned chats.

### 6. Attachments

Support:

- images
- PDFs
- video

Client needs:

- local picking
- size enforcement
- placeholder prompts for attachment-only sends
- backend-side revalidation of all uploads

### 7. PII controls

Persist per-user settings for:

- enabled entities
- redaction on/off
- approval requirement

If approval is enabled, add:

- `POST /pii/preview`
- `POST /pii/approve`
- redacted preview UI
- approve-and-send path

### 8. Subscription system

Keep one subscription interface in the app and let it select the provider:

- Apple IAP on iOS when user ID, wallet, and signer are available
- Stripe elsewhere

You will need:

- entitlement parsing utilities
- subscription status fetch
- Apple verification route
- Stripe checkout and portal routes
- subscription screen
- manage screen billing section

### 9. Speech-to-text

Add after the core chat flow is stable:

- `whisper.rn` native path
- `transformers` web path
- recording UI
- model preload strategy

### 10. Diagnostics and support

Add a lightweight diagnostics event store with:

- network events
- chat lifecycle events
- error capture
- export/copy support

This pays off quickly for mobile backgrounding and subscription debugging.

## Recommended provider tree

```tsx
<ThirdwebProvider>
  <AccountProvider>
    <NotificationsProvider>
      <SubscriptionProvider>
        <ChatHistoryProvider>
          <ChatProvider>
            <ThemeProvider>
              <RootLayoutNav />
            </ThemeProvider>
          </ChatProvider>
        </ChatHistoryProvider>
      </SubscriptionProvider>
    </NotificationsProvider>
  </AccountProvider>
</ThirdwebProvider>
```

## Minimum backend checklist

- `GET /user-hash`
- `GET /user`
- `POST /prompt`
- `GET /chat-history`
- `GET /chat`
- `POST /chat-history/pin`
- `POST /chat-history/unpin`
- `DELETE /chat`
- `POST /pii/preview`
- `POST /pii/approve`
- `GET /subscription-status`
- `POST /apple-iap/verify`
- `POST /stripe/create-portal-session`
- `POST /user/push-token`
- `DELETE /account`

## Product decisions worth locking early

- Whether `userHash` is permanent or session-scoped
- Whether legacy query auth is supported at all
- Whether PII approval is opt-in or default-on
- Whether Stripe remains available on iOS for grandfathered accounts
- Whether speech models are hosted by Pryv or a third party

## Common pitfalls

- Building chat streaming before making it reconnect-safe
- Treating `userHash` as authorization without validating wallet signatures
- Hard-coding billing assumptions instead of normalizing entitlements
- Letting docs drift from the actual provider-selection logic
- Shipping native dependencies without rebuilding the dev client

## If you only have time for one thing

Build the backend contract and auth model first. Most of the rest of the app becomes straightforward once signed requests, durable chat jobs, and subscription status are stable.
