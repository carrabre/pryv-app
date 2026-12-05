# Pryv Mobile

Private AI chat for mobile, built with Expo Router, wallet auth, streaming responses, optional PII redaction, and paid-only access.

See the [post-quantum migration status](docs/POST_QUANTUM.md) for transport support, offline recovery and production release requirements.

## What is in this repo

This repository contains:

- The React Native app used by Pryv mobile clients.
- A lightweight reference backend in `backend/` for streaming and chat-reconcile development.
- Integration docs for auth, subscriptions, backend contracts, and model hosting.

Current product areas in the app:

- Wallet-based authentication with signed request flows.
- Streaming chat with reconnect-safe resume behavior.
- Chat history with search, pinning, deletion, and optimistic updates.
- Attachment support for images, PDFs, and video.
- Optional PII redaction with per-entity controls and approval preview.
- Speech-to-text on native and web.
- Paid subscription flows with Apple IAP on iOS and Stripe checkout on non-iOS builds.
- Diagnostics and support tooling.

## Stack

- Expo SDK 53
- React Native 0.79
- Expo Router 5
- TypeScript
- Thirdweb v5
- `react-native-iap` for Apple subscriptions
- Stripe-backed mobile billing flows
- `whisper.rn` on native and `@huggingface/transformers` on web for speech-to-text

## Repo map

| Path | Purpose |
| --- | --- |
| `app/` | Expo Router routes such as `chat`, `login`, `manage`, and `subscription` |
| `components/` | Shared UI, chat UI, PII approval UI, and controls |
| `hooks/` | Chat, history, subscription, speech-to-text, theme, and PII settings |
| `providers/` | App-wide auth, subscription, chat, history, theme, and notifications state |
| `services/` | Billing and account deletion clients |
| `subscriptions/` | Subscription constants, API helpers, and entitlement utilities |
| `backend/` | Reference Express backend for streaming and chat history |
| `docs/` | Focused implementation and integration guides |

## Key runtime behavior

### Authentication

- Users connect a wallet in `app/login.tsx`.
- The app signs short-lived auth messages via `buildAuthMessage(...)`.
- `AccountProvider` bootstraps `userHash`, fetches the user profile, and restores local session state.

### Chat

- `app/chat.tsx` coordinates message rendering, submission, editing, background resume, and approval flows.
- `hooks/useChat.ts` builds prompt payloads, selects compatible models, and parses NDJSON streams.
- `hooks/useChatHistory.ts` manages chat list fetches, single-chat fetches, pin/unpin, delete, and local cache updates.

### Cross-device chat history

The mobile app shares desktop chat history when it uses the same Thirdweb wallet project and the same TEE backend as the web app. After wallet connection, `AccountProvider` signs `user_hash`, resolves the 64-character `userHash`, and `useChatHistory` reads encrypted v2 history from `/v2/chat-history` and chats from `/v2/chat`. Set `EXPO_PUBLIC_TEE_ENCLAVE_URL` to the same backend used by desktop, for example `https://api.pryv.ai`, and use the same `EXPO_PUBLIC_THIRDWEB_CLIENT_ID` as desktop's `NEXT_PUBLIC_THIRDWEB_CLIENT_ID`.

### Privacy / PII

- `hooks/usePiiSettings.ts` persists per-user redaction preferences.
- `components/chat/PiiSettingsModal.tsx` exposes entity-level controls and approval mode.
- `components/pii/PiiApprovalModal.tsx` shows the redacted preview, lets the user tune settings, and now supports a `Don't show again` action that disables approval mode.

### Billing

- `hooks/useSubscription.ts` uses the Apple subscription flow on iOS and the Stripe flow on non-iOS platforms.
- `screens/SubscriptionScreen.tsx` is the main plan-selection and management UI.
- `app/manage.tsx` shows account, subscription, and preferences sections. The old rewards section is no longer part of the manage screen.

## Local development

### Prerequisites

- Node 18+ (Node 20 recommended)
- Yarn 1.x
- Xcode for iOS work
- Android Studio for Android work
- A backend URL compatible with the app contract
- `EXPO_PUBLIC_THIRDWEB_CLIENT_ID`

### Install

```bash
yarn install
```

### Minimum environment

Create `.env` and set at least:

```env
EXPO_PUBLIC_THIRDWEB_CLIENT_ID=your_client_id
EXPO_PUBLIC_TEE_ENCLAVE_URL=http://127.0.0.1:8787
```

Use a public Apple-IAP-enabled backend for iOS billing work. Local loopback backends are fine for general app development, but Apple sandbox verification and restore flows should point at `https://dev.pryv.ai`; production App Store builds should point at `https://api.pryv.ai`.

Useful optional values:

```env
EXPO_PUBLIC_APP_SCHEME=pryvapp
EXPO_PUBLIC_PII_TEXT_REDACTION_ENGINE=presidio
EXPO_PUBLIC_PII_MODEL_SCORE_THRESHOLD=0.5
EXPO_PUBLIC_APPLE_IAP_ENABLED=true
# Set explicitly: Sandbox for local/TestFlight, Production for App Store release.
EXPO_PUBLIC_APPLE_IAP_ENVIRONMENT=Sandbox
EXPO_PUBLIC_STRIPE_CHECKOUT_ENABLED=true
EXPO_PUBLIC_STRIPE_BASIC_PRICE_ID=price_basic
EXPO_PUBLIC_STRIPE_PRO_PRICE_ID=price_pro

EXPO_PUBLIC_ASR_PRELOAD_ON_START=true
```

### Start the app

```bash
yarn start
```

Native runs:

```bash
yarn ios
yarn android
```

Useful project scripts:

```bash
yarn dev
yarn ios:dev
yarn ios:sim
yarn lint
yarn test
```

## iOS and EAS builds

Local native build:

```bash
yarn ios
```

Common EAS commands:

```bash
eas build --platform ios --profile development
eas build --platform ios --profile preview
eas build --platform ios --profile testflight
eas build --platform ios --profile production
```

`eas.json` pins Apple IAP to `Sandbox` for `local`, `development`, `preview`, and `testflight`, and to `Production` for the `production` profile.

For iOS purchase testing:

- Xcode-local StoreKit configuration is useful for UI and native module checks.
- Use `eas build --platform ios --profile testflight` when you want the real App Store-distributed beta path for Apple Sandbox purchases.
- End-to-end backend verification is only supported for real Apple Sandbox, TestFlight, or App Store transactions.
- The generated iOS project keeps the In-App Purchase capability enabled through the local Expo config plugin in `plugins/withAppleIapCapability.js`.

## Reference backend

The backend in `backend/` is intentionally limited. It is most useful for:

- Prompt streaming and async acceptance behavior
- Chat history retrieval
- Resume-safe streaming experiments
- Model metadata via `GET /v1/models`

It is not a complete production backend for:

- Wallet-auth enforcement
- User bootstrap endpoints
- Subscription status and billing
- PII preview/approval
- Account deletion

See `docs/readmes/backend/README.md` and `docs/TEE_BACKEND_README.md`.

## Important docs

| File | What it covers |
| --- | --- |
| `docs/CHAT_AUTH_RETRIEVAL_EXTERNAL_README.md` | Wallet auth, chat retrieval, pinning, and prompt/reconcile expectations |
| `docs/TEE_BACKEND_README.md` | Backend contract the mobile app expects |
| `docs/SUBSCRIPTION_REDIRECT_README.md` | Stripe mobile redirect contract |
| `docs/readmes/backend/README.md` | Reference backend capabilities and gaps |
| `docs/readmes/public-models/README.md` | Hosting speech-to-text model assets |
| `docs/README_FROM_SCRATCH.md` | Practical build-from-scratch architecture guide |
| [Pryv MCP guide](https://platform.pryv.ai/docs/mcp) | Public Pryv MCP guide for Codex and other remote MCP clients |
| `docs/mobile-security-review-2026-03-05.md` | Repo-specific security review and remediation plan |

## Current caveats

- The app still contains some legacy auth compatibility paths, especially around query-style auth and pinning fallbacks. Treat those as compatibility behavior, not the target security model.
- The reference backend is not suitable as-is for production auth or billing.
- Some older docs outside the README set may still describe archived or in-progress flows.

## Quick verification checklist

After setup, verify:

1. Wallet login reaches `/chat`.
2. Chat history loads and pin/unpin works.
3. A prompt can stream and reconcile after backgrounding.
4. Subscription status loads on `/subscription`.
5. PII settings and approval preview behave as expected.

## License

No `LICENSE` file is currently present in this repository.
