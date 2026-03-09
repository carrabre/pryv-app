# Pryv Mobile: Complete Self-Contained Technical Handbook

This document is intentionally written as a single-source handbook for this repository.

Goal: you should be able to understand how the entire app works, run it, debug it, and extend it without opening any other markdown file.

## 1. What This Repository Is

`expo-starter` is a React Native app (Expo Router) for private AI chat.

Primary capabilities:
- Wallet-based authentication via Thirdweb.
- Secure request authentication by signing structured messages.
- Streaming assistant responses over NDJSON.
- Attachments: image, PDF, and video.
- Optional PII redaction + optional human approval before send.
- Subscription flows:
  - Apple IAP on iOS (when enabled and user context exists).
  - Stripe flow on other platforms or fallback cases.
- Optional speech-to-text:
  - Native (`whisper.rn`) on iOS/Android.
  - Web (`@huggingface/transformers`) on web.
- Diagnostics timeline and export tooling for support.
- Push token registration + notification deep-link routing.
- On-chain rewards panel (token + tier NFT checks).

## 2. Tech Stack

Frontend:
- Expo SDK 53
- React Native 0.79
- Expo Router 5
- TypeScript
- Thirdweb v5
- `react-native-iap` for Apple subscriptions
- `lottie-react-native` for loading animations
- `react-native-markdown-display` for assistant rendering

Backend in this repo (`backend/`) is a **reference implementation**:
- Express + TypeScript
- NDJSON transport
- Job-based streaming that survives client disconnects
- In-memory state

Important: the reference backend is not the full production Pryv backend; details are in section 8.

## 3. How The App Starts (Boot Sequence)

Startup flow:
1. `index.js` loads polyfills (`Buffer`, `process`, random values) and Expo Router entry.
2. `app/_layout.tsx` initializes:
   - fonts
   - splash handling
   - global diagnostics console/error capture
   - Thirdweb provider
   - all app providers
3. Route guard logic in `RootLayoutNav` sends:
   - unauthenticated users to `/login`
   - authenticated users from `/login` to `/chat`
4. Deep-link listener handles payment/chat/manage callbacks.

Provider tree (in order):

```tsx
<ThirdwebProvider client={client} activeChain={chain}>
  <AccountProvider>
    <NotificationsProvider>
      <SubscriptionProvider>
        <ChatHistoryProvider>
          <ChatProvider>
            <ThemeProvider>
              <RootLayoutNav />
              <Toast />
            </ThemeProvider>
          </ChatProvider>
        </ChatHistoryProvider>
      </SubscriptionProvider>
    </NotificationsProvider>
  </AccountProvider>
</ThirdwebProvider>
```

## 4. Quick Start (From Zero)

### 4.1 Prerequisites

- Node.js 18+ (Node 20 LTS recommended)
- Yarn 1.x (recommended because lockfile is present) or npm
- iOS: Xcode + Simulator
- Android: Android Studio + emulator
- Thirdweb client ID
- Backend URL compatible with app API contract

### 4.2 Install

```bash
cd expo-starter
yarn install
# or: npm install --legacy-peer-deps
```

### 4.3 Environment Setup

```bash
cp .env.example .env
```

Minimum values to get boot + network wiring:

```env
EXPO_PUBLIC_THIRDWEB_CLIENT_ID=your_client_id
EXPO_PUBLIC_TEE_ENCLAVE_URL=http://127.0.0.1:8787
```

Important scheme note:
- `app.json` uses `scheme: "pryvapp"`.
- `services/stripeService.ts` defaults to `pryvapp` if `EXPO_PUBLIC_APP_SCHEME` is unset.
- Keep your configured scheme and app scheme aligned.

### 4.4 Start Backend (Reference)

```bash
cd backend
yarn install
yarn dev
```

Default port: `8787`.

### 4.5 Start App

Terminal 1 (Metro):

```bash
yarn start
```

Terminal 2 (native run, first time / after native changes):

```bash
yarn ios
# or
yarn android
```

### 4.6 Useful Scripts

From root `package.json`:

- `npm start`: `expo start --dev-client`
- `npm run dev`: start with clear cache
- `npm run ios`: `expo run:ios`
- `npm run ios:dev`: debug config
- `npm run android`: `expo run:android`
- `npm run android:dev`: debug variant
- `npm run ios:sim`: deterministic simulator + xcodebuild path
- `npm run lint`
- `npm run test`

Support scripts:
- `./scripts/setup-dev.sh`: convenience setup
- `./scripts/check-backend-connection.sh`: URL and health checks

## 5. Complete Environment Variable Reference

This table includes variables in `.env.example` plus variables read directly in code.

| Variable | Required | Used By | Purpose | Default/Notes |
|---|---:|---|---|---|
| `EXPO_PUBLIC_THIRDWEB_CLIENT_ID` | Yes | `lib/thirdweb.ts`, `app/_layout.tsx` | Thirdweb client initialization | App throws on missing value |
| `EXPO_PUBLIC_TEE_ENCLAVE_URL` | Yes for networked features | `constants/api.ts`, auth/chat/subscription services | Base API URL | Trailing slash trimmed |
| `EXPO_PUBLIC_APP_SCHEME` | Recommended | `services/stripeService.ts` | Deep-link return URI scheme | Falls back to `pryvapp` |
| `EXPO_PUBLIC_ALLOW_LEGACY_AUTH_QUERY` | Optional | auth/chat/subscription services | Legacy fallback to pass wallet auth via query params | default `false` (header auth only) |
| `EXPO_PUBLIC_ENABLE_DIAGNOSTICS` | Optional | `utils/diagnostics.ts`, diagnostics screens | Enables diagnostics capture/export outside dev builds | default `false` |
| `EXPO_PUBLIC_APPLE_IAP_ENABLED` | Optional | `hooks/useSubscription.ts` | Enable/disable Apple IAP selection | Apple path enabled unless explicitly `false` |
| `EXPO_PUBLIC_STRIPE_BASIC_PRICE_ID` | Optional | `screens/SubscriptionScreen.tsx` | Stripe plan mapping for Basic | Used by Stripe subscribe button |
| `EXPO_PUBLIC_STRIPE_PRO_PRICE_ID` | Optional | `screens/SubscriptionScreen.tsx` | Stripe plan mapping for Pro | Used by Stripe subscribe button |
| `EXPO_PUBLIC_ASR_MODEL_BASE_URL` | Optional | `useSpeechToText`, `speechToText/preload` | Native whisper model base URL | Defaults to HF whisper.cpp model URL |
| `EXPO_PUBLIC_ASR_WEB_MODEL_BASE_URL` | Optional | `useSpeechToText`, `speechToText/preload` | Web model hosting base | If unset, remote model allowed |
| `EXPO_PUBLIC_ASR_WEB_MODEL_ID` | Optional | web STT | Web model ID | `Xenova/whisper-base` |
| `EXPO_PUBLIC_ASR_PRELOAD_ON_START` | Optional | `useSpeechToTextPreload` | background prefetch on auth | default `true` |
| `EXPO_PUBLIC_CHAIN_ID` | Optional | `constants/rewards.ts`, `lib/thirdweb.ts` | chain for rewards/reads | fallback `8453` in rewards constant |
| `EXPO_PUBLIC_RPC_URL` | Optional | `constants/rewards.ts`, `lib/thirdweb.ts` | custom RPC override | if set, injected into selected chain |
| `EXPO_PUBLIC_TIER_NFT_ADDRESS` | Optional | `constants/rewards.ts` | shared NFT contract fallback | can be overridden per tier |
| `EXPO_PUBLIC_BASIC_NFT_ADDRESS` | Optional | `constants/rewards.ts` | basic tier NFT contract | overrides shared |
| `EXPO_PUBLIC_PRO_NFT_ADDRESS` | Optional | `constants/rewards.ts` | pro tier NFT contract | overrides shared |
| `EXPO_PUBLIC_BASIC_TOKEN_ID` | Optional | rewards | basic token id | default `0` |
| `EXPO_PUBLIC_PRO_TOKEN_ID` | Optional | rewards | pro token id | default `1` |
| `EXPO_PUBLIC_PRYV_TOKEN_ADDRESS` | Optional | rewards | ERC-20 points token address | if unset, points show "Not configured" |
| `THIRDWEB_SECRET_KEY` | No (currently unused in app code) | `.env.example` only | reserved / backend-side usage | not read by current frontend code |
| `EXPO_PUBLIC_PASSWORD_GATE_ENABLED` | No (currently unused in app code) | `.env.example` only | legacy/optional gate support | not read in current TS app code |
| `EXPO_PUBLIC_APP_PASSWORD` | No (currently unused in app code) | `.env.example` only | legacy/optional gate support | not read in current TS app code |
| `EXPO_PUBLIC_TELEGRAM_URL` | No (currently unused in app code) | `.env.example` only | legacy support link | manage screen uses hardcoded support URL |

Backend-only env vars:

| Variable | Used By | Purpose |
|---|---|---|
| `PORT` | `backend/src/index.ts` | server port (default `8787`) |
| `LOG_LEVEL` | `backend/src/log.ts` | structured log threshold (`debug/info/warn/error`) |

## 6. Architecture By Folder and File (Complete Map)

### 6.1 `app/` routes

| File | Role |
|---|---|
| `app/_layout.tsx` | global bootstrapping: providers, splash/font loading, diagnostics handlers, route guard, deep-link handling |
| `app/index.tsx` | route entry redirect (currently to `/login`) |
| `app/login.tsx` | wallet connect UI (`ConnectEmbed`), auth handoff |
| `app/chat.tsx` | core chat screen: list rendering, input submit, PII approve flow, stream/reconcile behavior, drawer |
| `app/manage.tsx` | settings dashboard: subscription, preferences, rewards, account actions, diagnostics controls |
| `app/subscription.tsx` | route wrapper that renders `SubscriptionScreen` |
| `app/diagnostics.tsx` | diagnostics timeline UI, filtering, copy/export, clear, verbosity toggle |
| `app/+native-intent.tsx` | native intent redirection gate; allows wallet callback paths, redirects others to root |
| `app/+not-found.tsx` | fallback 404 route |
| `app/+html.tsx` | web-only HTML shell customization |

### 6.1b `screens/`

| File | Role |
|---|---|
| `screens/SubscriptionScreen.tsx` | full subscription page UI rendered by `app/subscription.tsx`; plan cards, active plan state, Stripe/Apple management actions, legal links |

### 6.2 `providers/`

| File | Role |
|---|---|
| `providers/AccountProvider.tsx` | active wallet + user session, signed `/user-hash` exchange, signed `/user` fetch, auth state, logout cleanup |
| `providers/NotificationsProvider.tsx` | push permission/token registration and upload to backend, notification tap -> route |
| `providers/SubscriptionProvider.tsx` | global subscription prefetch/cache via `useSubscription` |
| `providers/ChatHistoryProvider.tsx` | global chat history prefetch/cache via `useChatHistory` |
| `providers/ChatProvider.tsx` | wraps `useChat`, tracks in-flight request/job metadata, optimistic title reconciliation |
| `providers/ThemeProvider.tsx` | persisted theme mode + effective color scheme |

### 6.3 `hooks/`

| File | Role |
|---|---|
| `hooks/useChat.ts` | prompt payload build, auth signing integration, NDJSON stream consumption, haptics, token spacing, assistant finalize, stop/reload/new-chat |
| `hooks/useChatHistory.ts` | signed fetch for `/chat-history` and `/chat`, optimistic list merges, local title upserts, PII param/segment cache |
| `hooks/useSubscription.ts` | runtime strategy selector: Apple IAP vs Stripe |
| `hooks/useAppleIapSubscription.ts` | StoreKit init/listeners, purchase/restore/verify, Stripe-entitlement fallback logic on iOS |
| `hooks/useStripeSubscription.ts` | subscription status fetch, checkout launch, customer portal launch |
| `hooks/usePiiSettings.ts` | persisted per-user PII settings (`skipAll`, entity list, require approval) |
| `hooks/useSpeechToText.ts` | recording + transcription orchestration (web/native paths) |
| `hooks/useSpeechToTextPreload.ts` | background model prefetch strategy after auth |
| `hooks/useOnchainAssets.ts` | reads token/NFT balances + metadata for rewards card |
| `hooks/useThemeColor.ts` | typed color lookup from theme palette |
| `hooks/useColorScheme.ts` | native color scheme hook export |
| `hooks/useColorScheme.web.ts` | web fallback for color scheme |

### 6.4 `lib/`

| File | Role |
|---|---|
| `lib/thirdweb.ts` | Thirdweb client creation, chain resolution with env-based overrides, wallet redirect URL helper |
| `lib/pii/types.ts` | PII request/response type contracts |
| `lib/pii/client.ts` | `/pii/preview` and `/pii/approve` HTTP helpers + error mapping |
| `lib/speechToText/types.ts` | unified STT interfaces |
| `lib/speechToText/index.ts` | platform export bridge |
| `lib/speechToText/index.native.ts` | whisper.rn engine, model download/init/transcribe/release |
| `lib/speechToText/index.web.ts` | transformers.js pipeline engine |
| `lib/speechToText/preload.ts` | model prefetch and preload state tracking |

### 6.5 `constants/`

| File | Role |
|---|---|
| `constants/api.ts` | backend URL helpers, endpoint names, upload limits |
| `constants/models.ts` | model IDs, providers, capability flags, defaults/fallback helpers |
| `constants/pii.ts` | PII entity taxonomy, labels, defaults |
| `constants/rewards.ts` | chain + token/NFT env parsing for rewards |
| `constants/whisperLanguages.ts` | supported STT language options |
| `constants/Colors.ts` | light/dark design tokens |

### 6.6 `utils/`

| File | Role |
|---|---|
| `utils/api.ts` | API error class, connectivity-aware fetch helper, header builders, auth message + ID generation, user-hash validation |
| `utils/ndjson.ts` | XHR-based NDJSON stream parser with inactivity handling and diagnostics hooks |
| `utils/attachments.ts` | image/video/pdf picking, image compression, size enforcement, data URL conversion |
| `utils/attachmentPlaceholders.ts` | placeholder text generation for attachment-only prompts |
| `utils/piiSegments.ts` | placeholder hydration + redaction count summaries |
| `utils/diagnostics.ts` | on-device diagnostics event store, sanitization, subscribers |
| `utils/haptics.ts` | guarded haptic helpers |
| `utils/notifications.ts` | expo-notifications registration + token retrieval |
| `utils/time.ts` | timestamp normalization and human date formatting |
| `utils/formatAddress.ts` | wallet address formatter |

### 6.7 `services/` and `subscriptions/`

| File | Role |
|---|---|
| `services/stripeService.ts` | Stripe checkout/session/portal/status transport logic |
| `services/accountDeletion.ts` | typed `DELETE /account` client with user-friendly error mapping |
| `subscriptions/constants.ts` | product IDs, plan metadata, Apple environment helper |
| `subscriptions/api.ts` | subscription status + Apple verify API wrappers, appAccountToken storage helpers |

### 6.8 `components/`

Core UI:

| File | Role |
|---|---|
| `components/icons.tsx` | all icon primitives used throughout UI |
| `components/PryvLogo.tsx` | SVG logo |
| `components/LoadingScreen.tsx` | full-screen loading state |
| `components/LottieLoading.tsx` | lottie animation with fallback indicator when native module missing |
| `components/ErrorScreen.tsx` | global connection error state |
| `components/ChatDrawer.tsx` | animated side drawer with search/history/new chat |
| `components/DeleteAccountButton.tsx` | destructive account deletion confirmation and execution |
| `components/RewardsCard.tsx` | on-chain token/NFT panel |
| `components/ThemedText.tsx` | theme-aware text primitive |
| `components/ThemedView.tsx` | theme-aware container primitive |
| `components/ThemedButton.tsx` | lightweight themed button |
| `components/ThemedInput.tsx` | lightweight themed input |
| `components/ExternalLink.tsx` | web-aware external link helper |
| `components/SocialProfileCard.tsx` | optional thirdweb social profile display |
| `components/Collapsible.tsx` | collapsible content utility |
| `components/ParallaxScrollView.tsx` | parallax utility view |
| `components/HelloWave.tsx` | example decorative component |
| `components/navigation/TabBarIcon.tsx` | tab icon wrapper |

Chat UI components:

| File | Role |
|---|---|
| `components/chat/Greeting.tsx` | empty-state greeting |
| `components/chat/Message.tsx` | markdown rendering, link handling, attachment preview, PII highlight injection |
| `components/chat/ThinkingMessage.tsx` | in-progress animation row |
| `components/chat/MessageActions.tsx` | copy/edit/thumb actions |
| `components/chat/MultimodalInput.tsx` | textarea + attachment picker + mic + PII toggle + web search + send/stop |
| `components/chat/ModelSelector.tsx` | model dropdown |
| `components/chat/PiiToggleButton.tsx` | compact PII status/entry button |
| `components/chat/PiiSettingsModal.tsx` | bottom-sheet settings for PII entities and approval toggle |
| `components/chat/PiiRedactionSummary.tsx` | chips summarizing what was redacted |
| `components/chat/PiiHighlight.tsx` | inline highlighted redacted values |
| `components/chat/ChatHistoryItem.tsx` | row item for drawer chat list |

PII approval modal:

| File | Role |
|---|---|
| `components/pii/PiiApprovalModal.tsx` | redaction preview UI with knobs, placeholder/value mapping, approve+send flow |

Shared UI primitives:

| File | Role |
|---|---|
| `components/ui/Button.tsx` | design-system button with haptic variants |
| `components/ui/Input.tsx` | single-line themed input |
| `components/ui/Textarea.tsx` | auto-resizing multiline input |
| `components/ui/Dropdown.tsx` | modal dropdown with disabled reasons |
| `components/ui/Avatar.tsx` | user/assistant avatar primitive |

### 6.9 `backend/src/` (reference backend)

| File | Role |
|---|---|
| `backend/src/index.ts` | express app boot, CORS/json middleware, request close logging |
| `backend/src/routes.ts` | all HTTP endpoints in reference server |
| `backend/src/jobs.ts` | async token-emitting worker simulation + final persistence |
| `backend/src/state.ts` | in-memory stores for users/chats/jobs/push tokens |
| `backend/src/ndjson.ts` | NDJSON response helpers |
| `backend/src/push.ts` | Expo push send helper |
| `backend/src/types.ts` | state/job interfaces |
| `backend/src/ids.ts` | request and entity ID generation |
| `backend/src/log.ts` | structured log helper |

### 6.10 Root config and scripts

| File | Role |
|---|---|
| `package.json` | app dependencies, scripts, lint/test commands, Expo entry metadata |
| `app.json` | Expo app config, bundle/package IDs, scheme, permissions, plugins |
| `index.js` | runtime polyfills + Expo Router entrypoint |
| `metro.config.js` | Node polyfill mapping and resolver settings for RN |
| `babel.config.js` | Babel preset and Reanimated plugin |
| `eas.json` | EAS build profile configuration |
| `scripts/setup-dev.sh` | helper for first-time setup (`.env`, dependency install) |
| `scripts/check-backend-connection.sh` | backend URL diagnostics and endpoint reachability checks |
| `scripts/reset-project.js` | Expo template reset utility (not part of app runtime) |
| `scripts/fix-rn-iap-nitro-shim.js` | utility script that repairs missing Nitro IAP generated shim/header artifacts in some native install scenarios |

## 7. Core Runtime Flows (Detailed)

### 7.1 Authentication and Session Creation

1. User connects wallet on `/login` via Thirdweb `ConnectEmbed`.
2. `AccountProvider` requests a signed auth message:

```ts
buildAuthMessage('user_hash')
// Pryv TEE | action=user_hash | nonce=<uuid> | ts=<iso>
```

3. App calls `GET /user-hash` with signed auth headers (`x-wallet-address`, `x-auth-message`, `x-auth-sig`).
4. Backend returns `userHash` (expected 64-char hex).
5. App validates format (`isValidUserHash`), caches it per wallet in AsyncStorage.
6. App signs another message for user profile read and requests `/user`.
7. `isAuthenticated` is considered true when wallet + userHash exist.

Important storage keys:
- `pryv_user_hash_<walletAddressLowercased>`
- `walletAddress`
- `pryv_password_verified_*` keys are cleared on logout

### 7.2 Chat Request Build and Send

When user submits in `MultimodalInput`:
- text + attachment list + web search flag are sent to `app/chat.tsx` handler.
- `useChat.buildPromptRequest` performs:
  - `userId` readiness validation
  - attachment placeholder generation when no text
  - model capability fallback
  - image/pdf attachment extraction
  - context condensation from prior messages
  - PII setting normalization

Model fallback rules:
- non-vision model + image -> auto switch to default vision model
- no PDF support + pdf attached -> default PDF model
- no web search support + webSearch enabled -> default web-search model
- no video support + video attached -> default video model

### 7.3 Prompt Transport and Stream Parsing

`useChat.sendPromptRequest`:
- signs `buildAuthMessage('prompt')` using wallet signer
- sends request to `/prompt`
- sets `Prefer: respond-async` on iOS production-style behavior path
- if video exists, sends multipart `FormData` with `payload` + `file`
- otherwise sends JSON

Stream parser (`utils/ndjson.ts`):
- uses `XMLHttpRequest` for RN compatibility
- parses line-delimited JSON as chunks arrive
- tracks inactivity after first data packet

`useChat` handles stream objects:
- `{ w: [...] }` -> token append and throttled UI ticker
- `{ complete: true, assistantMessage: ... }` -> finalize message
- `{ accepted: true, jobId: ... }` -> async accepted mode
- usage-limit payloads -> sets `limitInfo` and blocks future sends
- `{ error: ... }` -> status error + error haptic

Token joining logic avoids `Helloworld` by inserting spaces only when needed.

### 7.4 Stop, Backgrounding, and Resume Reconciliation

- `stop()` aborts active controller and invalidates request token.
- `app/chat.tsx` listens to `AppState` transitions.
- If stream aborts on background, app marks state and reconciles on foreground.
- Reconcile path polls/fetches chat history + chat messages and calls `loadChat`.
- This is designed to work with disconnect-safe backend job persistence.

### 7.5 PII Settings and Approval

PII settings are stored per user (`@pii_settings:<userId>` fallback to global key).

Settings fields:
- `skipAll`: disable redaction entirely
- `entities`: selected entity types
- `requireApproval`: route prompt through preview/approval modal

If `requireApproval` is true:
1. app builds a draft request and calls `/pii/preview` with signed wallet auth.
2. `PiiApprovalModal` displays redacted preview and tuning knobs.
3. user approves -> app calls `/pii/approve` to obtain approval token.
4. app sends final prompt with approval token.

Video attachments force PII redaction off in current implementation.

### 7.6 Attachment Pipeline

`utils/attachments.ts` handles all attachment input:
- `pickImages()` (gallery images, auto-compress if oversized)
- `takePhoto()` (camera)
- `pickVideos()` (single video, max size gate)
- `pickDocuments()` (PDF)
- `pickFiles()` (generic mixed picker)

Limits (`constants/api.ts`):
- images: 1.0 MB each (`MAX_VISION_IMAGE_MB`)
- max images per prompt: 5
- pdf: 32 MB
- pdf pages (for PII config): 100
- video: 100 MB
- max videos per prompt: 1

### 7.7 Speech-to-Text

Hook: `useSpeechToText`.

Native path:
- dynamically imports `expo-av` for recording
- records WAV-ish settings
- initializes whisper engine from `lib/speechToText/index.native.ts`
- downloads `ggml-base.bin` if missing
- transcribes via `whisper.rn`

Web path:
- records via `MediaRecorder`
- decodes + resamples audio to 16k
- transcribes via `@huggingface/transformers` pipeline

Background preload:
- `useSpeechToTextPreload` attempts prefetch after auth and app state changes
- controlled by `EXPO_PUBLIC_ASR_PRELOAD_ON_START`

### 7.8 Subscription Flows

Unified hook: `useSubscription()`.

Selection logic:
- iOS + userId + Apple flag not false -> Apple IAP hook
- otherwise -> Stripe hook

Apple flow (`useAppleIapSubscription`):
- init StoreKit connection
- fetch products: `pryv.basic`, `pryv.pro`
- listen for purchase updates/errors
- fetch StoreKit JWS via `getTransactionJwsIOS`
- verify with backend `/apple-iap/verify`
- supports restore and Apple subscription management deep link
- if backend entitlement says provider=stripe, opens Stripe portal instead

Stripe flow (`useStripeSubscription` + `stripeService`):
- signed auth header pattern `pryv-auth:<wallet>:<timestamp>`
- fetch status via `/api/mobile/subscription-status`
- checkout via `/api/mobile/subscribe-simple`
- portal via `/api/mobile/create-portal-session`
- browser deep-link return handling

Product constants in `subscriptions/constants.ts`:
- `pryv.basic` -> Basic
- `pryv.pro` -> Pro

### 7.9 Rewards / On-Chain Assets

`useOnchainAssets` reads:
- ERC20 points token balance
- ERC1155 tier NFT balances + metadata image

`RewardsCard` shows:
- points
- Basic NFT ownership
- Pro NFT ownership
- refresh action

Addresses and token IDs are configured from env via `constants/rewards.ts`.

### 7.10 Notifications

`NotificationsProvider`:
- asks notification permission
- gets Expo push token via `utils/notifications.ts`
- uploads token to `/user/push-token` with current `userHash`
- on notification response, routes to `/chat` with optional `chatId` param

### 7.11 Diagnostics System

`utils/diagnostics.ts` keeps a rolling event log in AsyncStorage.

Properties:
- max events: 200
- default sanitized mode removes sensitive keys/payloads
- optional verbose mode
- pub/sub for live UI updates
- disabled in production unless `EXPO_PUBLIC_ENABLE_DIAGNOSTICS=true`

`/diagnostics` screen allows:
- filter views (all/chat/net/console/errors)
- copy all or last 5 minutes
- clear timeline
- toggle verbose mode

## 8. Backend API Contract (What the App Needs)

### 8.1 Full App Contract (production-compatible backend)

Auth/account:
- `GET /user-hash`
- `GET /user`
- `DELETE /account`

Chat:
- `POST /prompt`
- `GET /chat-history`
- `GET /chat`

PII:
- `POST /pii/preview`
- `POST /pii/approve`

Subscription/billing:
- `GET /subscription-status`
- `POST /apple-iap/verify`
- Stripe routes used by mobile service:
  - `POST /api/mobile/subscribe-simple`
  - `GET /api/mobile/subscription-status`
  - `POST /api/mobile/create-portal-session`

Push:
- `POST /user/push-token`

### 8.2 Reference Backend in This Repo

Implemented now:
- `GET /health`
- `POST /prompt`
- `GET /prompt/jobs/:jobId/stream`
- `GET /chat-history`
- `GET /chat`
- `POST /user/push-token`
- stub: `POST /pii/preview` (501)
- stub: `POST /pii/approve` (501)

Not implemented in reference backend:
- `/user-hash`
- `/user`
- `/subscription-status`
- `/apple-iap/verify`
- Stripe mobile endpoints
- `/account`

So the reference backend is best for chat streaming behavior testing, not full end-to-end authentication/subscription/account lifecycle.

### 8.3 Prompt Stream Event Shapes

Typical streaming lifecycle:

```json
{"jobId":"job_x","assistantMessageId":"msg_x","accepted":true}
{"w":["Response"]}
{"w":[" (mock)"]}
{"complete":true,"assistantMessage":{"id":"msg_x","content":"Response (mock)","createdAt":123}}
```

Possible limit event:

```json
{"limit_reached":true,"tier":"free","days_until_reset":3}
```

### 8.4 Security Pattern Used by Frontend

For protected reads/writes, app signs auth messages and passes:
- `x-wallet-address`
- `x-auth-message`
- `x-auth-sig`
- optional legacy query auth only when `EXPO_PUBLIC_ALLOW_LEGACY_AUTH_QUERY=true`

Common actions used in `buildAuthMessage(action)`:
- `user_hash`
- `user_read`
- `prompt`
- `chat_history_read`
- `chat_read`
- `subscription_status_read`
- `pii_preview`
- `pii_approve`

## 9. Data, Persistence, and Local State

Persistent keys used by app:
- `pryv_user_hash_<wallet>`
- `@pryv_theme_mode`
- `@pii_settings` and `@pii_settings:<userId>`
- `pryv_app_account_token_<userId>`
- `pryv:diagnostics:v1`
- `pryv:diagnostics:settings:v1`
- `walletAddress`
- `pryv_password_verified_*` (cleared on logout)

In-memory state domains:
- auth/user state (`AccountProvider`)
- subscription status (`SubscriptionProvider`)
- chat state + streaming status (`ChatProvider` + `useChat`)
- chat history summaries and PII caches (`ChatHistoryProvider`)
- theme state (`ThemeProvider`)

## 10. App Configuration and Native Notes

### 10.1 `app.json` highlights

- `scheme: "pryvapp"`
- iOS bundle ID: `com.pryv.xyz`
- Android package: `com.pryv.xyz`
- plugin: `expo-router`
- plugin: `expo-build-properties` with new architecture enabled
- plugin: `react-native-iap`

### 10.2 Metro and Polyfills

- `metro.config.js` injects Node polyfills (`crypto`, `stream`, `buffer`, `process`, etc.)
- `index.js` ensures globals (`Buffer`, `process`) are present
- Thirdweb RN adapter loaded on native

### 10.3 Native dependency behavior

If native module missing in current dev binary:
- `LottieLoading` falls back to `ActivityIndicator`.
- STT hook throws friendly install/rebuild errors.

After adding native dependencies, rebuild native app:

```bash
npx expo prebuild --clean
(cd ios && pod install)
yarn ios
```

## 11. UI/UX Behavior Summary

- Theme-aware design tokens from `constants/Colors.ts`.
- Haptics are consistently fired on key interactions (`utils/haptics.ts`).
- Chat message rendering supports markdown and rich link handling.
- PII highlights are embedded into rendered markdown text via marker injection.
- Chat drawer supports search and streaming indicators.
- Manage screen organizes settings in accordion sections:
  - Subscription
  - Preferences
  - Rewards
  - Account

## 12. Troubleshooting Playbook

### 12.1 App fails at startup with missing Thirdweb ID

Symptom:
- throw in layout/client init.

Fix:
```bash
cp .env.example .env
# set EXPO_PUBLIC_THIRDWEB_CLIENT_ID
npx expo start --clear
```

### 12.2 Network request failures

Check:
- `EXPO_PUBLIC_TEE_ENCLAVE_URL` is set and reachable from emulator/device.
- iOS simulator commonly uses `localhost` or `127.0.0.1`.
- Android emulator commonly uses `10.0.2.2` for host machine.

Use:
```bash
./scripts/check-backend-connection.sh
```

### 12.3 Streaming breaks when backgrounding

This is expected unless backend is disconnect-safe.

Need backend behavior:
- create job immediately
- continue job after socket disconnect
- persist assistant message independent of stream
- allow chat reconcile via `/chat`

Reference implementation in this repo already models this behavior for `/prompt`.

### 12.4 IAP errors on iOS

Verify:
- product IDs exist exactly: `pryv.basic`, `pryv.pro`
- built in dev client or EAS build (not Expo Go)
- StoreKit testing setup is correct
- backend `/apple-iap/verify` implemented

### 12.5 STT errors

If message says missing recording dependency:
- install `expo-av`
- rebuild native app

If message says missing whisper dependency:
- ensure `whisper.rn` is installed and native build includes it

### 12.6 Lottie fallback always visible

Cause:
- dev binary missing native lottie module.

Fix:
- rebuild native app with current dependencies.

## 13. Full Build/Release Notes

Local EAS config (`eas.json`) profiles:
- `local`
- `development`
- `preview`
- `production`

Typical release commands:

```bash
eas build --platform ios --profile production
eas build --platform android --profile production
```

## 14. Practical "Build This App From Scratch" Blueprint

If recreating this app architecture elsewhere, implement in this order:

1. Navigation and provider shell.
2. Wallet auth and signed identity exchange.
3. Chat core with NDJSON streaming and stop control.
4. Chat history retrieval and optimistic local history list.
5. Attachment pipeline with strict file limits.
6. PII settings and optional preview/approval route.
7. Subscription abstraction with Apple + Stripe implementations.
8. Notifications and deep-link routing.
9. Diagnostics logging and export.
10. Optional STT and on-chain rewards features.

## 15. Known Mismatches / Important Caveats

- `.env.example` includes some variables currently not read in TypeScript app runtime (`THIRDWEB_SECRET_KEY`, password-gate variables, telegram URL).
- Reference backend is intentionally incomplete for auth/subscription/account deletion routes.
- For full parity testing, point app to production-compatible backend implementing full contract in section 8.1.

## 16. Mobile Security Review (2026-03-05)

This repository has a repo-specific mobile security review at [`docs/mobile-security-review-2026-03-05.md`](docs/mobile-security-review-2026-03-05.md).

Review scope:
- React Native app code
- iOS native config and entrypoints
- Android native config and entrypoints
- Auth/session, storage, uploads, push, deep links, subscriptions, and speech-to-text flows

Environment limits during the review:
- No booted iOS simulator was available.
- Android build/runtime validation was limited because the local environment did not have a Java runtime.
- Supply-chain review was based on lockfiles plus targeted advisory spot-checking, not a full audit-tool run.

### 16.1 Executive Summary

The app has a reasonable privacy-oriented backend routing model for chat and PII handling, but the mobile client still exposes sensitive identity and session material in ways that conflict with Pryv's privacy goals. The highest-risk issues are plaintext persistence of identity artifacts in `AsyncStorage`, wallet-auth material in query strings and logs, intentional unsigned fallbacks for chat-history operations, and Android release settings that are not production-safe.

Positive controls are present:
- iOS App Transport Security disables arbitrary loads.
- Android disables backup and device-transfer extraction.
- Diagnostics are disabled by default and sanitize sensitive fields when enabled.
- No app-code persistence of full chat transcripts in `AsyncStorage` or MMKV was found during this review.

### 16.2 Findings Table

| ID | Severity | Confidence | Title |
| --- | --- | --- | --- |
| F-01 | High | High | Sensitive identity and billing artifacts are stored in `AsyncStorage` instead of secure storage |
| F-02 | High | High | Wallet auth material is exposed in query strings, request bodies, and logs |
| F-03 | High | Medium | Chat-history read and pin flows intentionally fall back to unsigned requests |
| F-04 | High | High | Android release builds are configured with a debug keystore and no default obfuscation/minification |
| F-05 | Medium | Medium | Push-token registration is unauthenticated and notification routing trusts unvalidated `chatId` data |
| F-06 | Medium | High | Deep-link handling is overly permissive and accepts spoofable navigation events |
| F-07 | Medium | High | The app lacks screen-capture/app-switcher redaction and any biometric gate for persisted sessions |
| F-08 | Medium | High | Speech-to-text downloads model files from Hugging Face and persists them locally without integrity controls |
| F-09 | Medium | High | Android native build files are ignored from version control, weakening release integrity and auditability |

### 16.3 Detailed Findings

#### F-01. Sensitive identity and billing artifacts are stored in `AsyncStorage` instead of secure storage

Evidence:
- [`providers/AccountProvider.tsx`](providers/AccountProvider.tsx) stores `userHash` and wallet identity state and restores them on launch.
- [`subscriptions/api.ts`](subscriptions/api.ts) stores Apple `appAccountToken` values.
- [`hooks/usePiiSettings.ts`](hooks/usePiiSettings.ts) stores PII preferences in plaintext.
- [`providers/AccountProvider.tsx`](providers/AccountProvider.tsx) clears some auth state on logout, but not `pryv_app_account_token_*` keys.

Impact:
- A stolen device, device malware, or filesystem acquisition can recover stable identity and billing artifacts.
- Residual app-account tokens weaken account separation after logout.

Required fix:
- Move sensitive artifacts to Keychain/Keystore-backed storage or stop persisting them.
- Clear all account-bound state on logout and account switch.

#### F-02. Wallet auth material is exposed in query strings, request bodies, and logs

Evidence:
- [`utils/api.ts`](utils/api.ts) can attach `walletAddress`, `message`, and `signature` to query strings.
- [`providers/AccountProvider.tsx`](providers/AccountProvider.tsx) uses query auth for `/user-hash` and `/user`.
- [`hooks/useChatHistory.ts`](hooks/useChatHistory.ts) uses query auth for `/chat-history` and `/chat`, and logs request details.
- [`hooks/useChat.ts`](hooks/useChat.ts) duplicates auth material into the request body even when headers already carry it.
- [`services/stripeService.ts`](services/stripeService.ts) logs wallet-linked auth details in development paths.
- [`app/_layout.tsx`](app/_layout.tsx) only suppresses console output when `EXPO_PUBLIC_DISABLE_CONSOLE=true`.

Impact:
- Signed auth material can leak through device logs, proxies, crash reports, and network tooling.
- This broadens exposure of otherwise transient wallet-auth artifacts.

Required fix:
- Remove auth from query strings entirely.
- Stop duplicating signatures into request bodies.
- Strip sensitive logging at build time instead of relying on an opt-in environment flag.

#### F-03. Chat-history read and pin flows intentionally fall back to unsigned requests

Evidence:
- [`hooks/useChatHistory.ts`](hooks/useChatHistory.ts) falls back to unsigned `/chat-history`, `/chat`, and pin/unpin requests when signing is unavailable.

Impact:
- If the backend does not fail closed, a recovered `userHash` may be enough to read or mutate chat state.
- Even if the backend currently rejects these requests, the mobile client normalizes insecure fallback behavior.

Required fix:
- Remove unsigned fallbacks for chat-history reads and mutations.
- Fail closed when signing is unavailable.

#### F-04. Android release builds are configured with a debug keystore and no default obfuscation/minification

Evidence:
- [`android/app/build.gradle`](android/app/build.gradle) assigns the debug signing config to release.
- [`android/app/build.gradle`](android/app/build.gradle) only enables shrinking/obfuscation behind a property that defaults to off.
- [`android/app/proguard-rules.pro`](android/app/proguard-rules.pro) is minimal.
- [`android/gradle.properties`](android/gradle.properties) enables the dev-client network inspector.

Impact:
- Debug-signed release artifacts are not suitable for production distribution.
- Weak release hardening increases reverse-engineering and tampering risk.

Required fix:
- Use a real release signing key or managed app-signing flow.
- Enable R8/Proguard by default for release artifacts.
- Remove dev-only inspection tooling from production builds.

#### F-05. Push-token registration is unauthenticated and notification routing trusts unvalidated `chatId` data

Evidence:
- [`providers/NotificationsProvider.tsx`](providers/NotificationsProvider.tsx) registers push tokens using `{ userId, expoPushToken }` without wallet-auth proof.
- [`providers/NotificationsProvider.tsx`](providers/NotificationsProvider.tsx) routes notification taps directly from `chatId`.
- [`utils/notifications.ts`](utils/notifications.ts) always shows alerts when notifications are received.

Impact:
- If the backend trusts `userId` alone, push registration can be poisoned or mis-bound.
- Unvalidated `chatId` values can force navigation to attacker-chosen destinations.

Required fix:
- Require signed auth for `/user/push-token`.
- Validate `chatId` format and reject malformed payloads.
- Use privacy-safe notification presentation defaults.

#### F-06. Deep-link handling is overly permissive and accepts spoofable navigation events

Evidence:
- [`app/_layout.tsx`](app/_layout.tsx) accepts `payment`, `chat`, `manage`, and legacy Stripe paths without source or state validation.
- [`app/+native-intent.tsx`](app/+native-intent.tsx) passes through any path containing `wallet-callback` or `walletId` and logs the inbound path.
- [`ios/pryv/Info.plist`](ios/pryv/Info.plist) and [`android/app/src/main/AndroidManifest.xml`](android/app/src/main/AndroidManifest.xml) register broad custom URL schemes.

Impact:
- Attackers can spoof payment-success UX, force navigation, or interfere with wallet callback handling.

Required fix:
- Add a strict host/path allowlist and parameter validation.
- Require nonce/state checks on wallet and payment callbacks.

#### F-07. The app lacks screen-capture/app-switcher redaction and any biometric gate for persisted sessions

Evidence:
- No repo-tracked mobile code uses `FLAG_SECURE`, `expo-screen-capture`, `LocalAuthentication`, or secure-storage wrappers.
- [`android/app/src/main/java/com/pryv/xyz/MainActivity.kt`](android/app/src/main/java/com/pryv/xyz/MainActivity.kt) has no secure-window configuration.
- [`ios/pryv/AppDelegate.swift`](ios/pryv/AppDelegate.swift) has no background redaction overlay or reopen gate.
- Sessions persist across launches in `AsyncStorage`.

Impact:
- Chat content and wallet-linked state can be exposed in screenshots, screen recording, or app-switcher previews.
- Persisted sessions increase the blast radius on a lost or briefly accessed unlocked device.

Required fix:
- Add Android screen-capture protection and iOS app-switcher redaction.
- Add an optional biometric or lock-screen gate before reopening sensitive screens.

#### F-08. Speech-to-text downloads model files from Hugging Face and persists them locally without integrity controls

Evidence:
- [`lib/speechToText/index.native.ts`](lib/speechToText/index.native.ts) uses Hugging Face as the default model source.
- The same file stores models in `FileSystem.documentDirectory/whisper/` and downloads them directly.

Impact:
- This creates a direct third-party network dependency outside Pryv-controlled infrastructure.
- Downloaded artifacts are not verified against a pinned hash or signature.

Required fix:
- Route model delivery through Pryv infrastructure or verify a pinned artifact hash.
- Move the model to a managed cache location and provide cleanup behavior if persistence is optional.

#### F-09. Android native build files are ignored from version control, weakening release integrity and auditability

Evidence:
- [`.gitignore`](.gitignore) ignores `android/`.
- Android native files existed locally during review, but they are not tracked in normal source control.

Impact:
- Android-specific security and release controls are not subject to normal code review and can drift locally.

Required fix:
- Commit the Android native tree or generate it deterministically in CI with enforced diff checks.

### 16.4 Remediation Roadmap

0-7 days:
- Remove unsigned fallbacks from chat-history read and pin flows.
- Stop sending auth material in query strings.
- Remove logs that emit auth payloads, wallet addresses, user IDs, or full request URLs.
- Move `userHash`, wallet address, and app-account token storage to secure storage or stop persisting them.
- Fix Android release signing and enable release hardening by default.
- Require signed auth on `/user/push-token`.

1-4 weeks:
- Add strict deep-link validation with state/nonce checks.
- Validate push payload routing and adopt privacy-safe notification presentation.
- Add screenshot protection, app-switcher redaction, and an optional biometric gate.
- Decide whether speech-to-text model delivery must route through Pryv infrastructure.
- Commit or deterministically generate Android native files in CI.

1-3 months:
- Replace repeated signed-message transport with short-lived mobile session tokens after wallet auth.
- Add CI checks for auth-in-query regressions, sensitive logging, debug keystore usage, missing obfuscation, and untracked native files.
- Add a recurring SBOM/advisory review step for mobile dependencies.

### 16.5 Scorecard (0-5)

| Category | Score | Notes |
| --- | --- | --- |
| AuthN | 2 | Good nonce construction, but unsigned fallback paths and spoofable callback handling materially weaken the model. |
| Token storage | 1 | Sensitive identity and billing artifacts are stored in `AsyncStorage`, and logout does not fully clear account-bound state. |
| Data-at-rest | 2 | No local chat DB was found, but sensitive session artifacts persist unprotected and there is no screenshot/app-switcher redaction. |
| Network security | 2 | ATS and Android release cleartext defaults are reasonable, but query-string auth, unauthenticated push registration, and no pinning keep this low. |
| Deep links | 2 | Custom schemes are broad and callback/navigation validation is weak. |
| Upload safety | 3 | Size limits and type gating exist, but MIME trust and inline base64 conversion still rely heavily on backend-side revalidation. |
| Privacy / Telemetry | 2 | Diagnostics are off and sanitized by default, but console logging is extensive and production suppression is optional. |
| Supply chain | 2 | Manual spot-checking found no confirmed currently affected direct dependency in the sampled set, but Android source-control posture and release hygiene are weak. |

Supply-chain note:
- The review spot-checked OSV advisory GHSA-fh52-7272-96j8 for `react-native-mmkv`; the resolved versions in `package-lock.json` were above the affected ranges. This was not a full dependency audit.

## 17. License

No explicit `LICENSE` file is currently present in this repository. Add one before public redistribution.
