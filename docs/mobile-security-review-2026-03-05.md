# Pryv React Native Mobile Security Review

Date: 2026-03-05

## 1. Executive Summary

Pryv’s mobile app has a solid privacy-oriented server routing model for chat and PII flows, but the client currently undermines several of those privacy guarantees. The most serious issues are: sensitive identity/session artifacts stored in `AsyncStorage`, wallet-auth material propagated in query strings and logs, intentional unsigned fallbacks for chat-history operations, and an Android release configuration that is not production-safe.

Positive controls are present. iOS App Transport Security disables arbitrary loads, Android disables backup and device-transfer extraction, diagnostics are disabled by default and sanitize sensitive fields when enabled, and I did not find app-code persistence of full chat transcripts in `AsyncStorage` or MMKV. Those controls do not offset the high-risk gaps above.

## 2. Scope & Methodology

Scope reviewed:

- React Native application code
- iOS native configuration and entrypoints
- Android native configuration and entrypoints
- Auth/session, storage, uploads, push, deep links, subscriptions, and speech-to-text flows
- Dependency posture from `package.json`, `package-lock.json`, `yarn.lock`, `Podfile.lock`, and Gradle/CocoaPods metadata

Method used:

- Static code and config review of the mobile codebase
- Targeted local environment checks for simulator/build feasibility
- Manual advisory spot-checking against primary/public sources where available

Environment limitations:

- No booted iOS simulator was available during this review.
- `xcodebuild -list -workspace ios/PryvChat.xcworkspace` succeeded, so the iOS workspace is present and inspectable.
- Android runtime/build validation was limited because `./gradlew tasks --all` failed with `Unable to locate a Java Runtime`.
- I did not run `npm audit` or Gradle/CocoaPods audit tooling in this session, so supply-chain findings are based on lockfile review plus manual advisory spot-checking.

Sources used for dependency validation:

- OSV advisory for `react-native-mmkv`: <https://osv.dev/vulnerability/GHSA-fh52-7272-96j8>

## 3. Architecture / Data Flows

Primary device-to-service flow:

1. Login uses Thirdweb in-app wallets and redirect callbacks from `pryvapp://` / `exp+pryv://`.
2. The app signs wallet messages in `AccountProvider`, exchanges them for `userHash`, and then fetches the user profile.
3. Prompt and PII flows are sent to Pryv backend URLs via `EXPO_PUBLIC_TEE_ENCLAVE_URL`.
4. Images and PDFs are converted to inline base64 payloads; videos are sent as multipart uploads.
5. Chat history is fetched from Pryv endpoints using `userId` equal to the `userHash`.
6. Subscription state is handled through Pryv mobile APIs plus Apple IAP and Stripe browser flows.
7. Push tokens are registered with `/user/push-token`.
8. Speech-to-text downloads Whisper model files directly from Hugging Face and stores them locally under the app document directory.

Observed non-Pryv destinations in client code:

- Thirdweb / wallet SDK infrastructure
- Apple IAP and App Store subscription management
- Stripe browser sessions
- Hugging Face for Whisper model downloads
- Static external links such as Pryv site, Telegram support, and explorer URLs

## 4. Findings Table + Detailed Writeups

### Findings Table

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

### F-01: Sensitive identity and billing artifacts are stored in `AsyncStorage` instead of secure storage

Severity: High  
Confidence: High

Evidence:

- `userHash` is stored per-wallet and as an active session token in [`providers/AccountProvider.tsx:78`](../providers/AccountProvider.tsx#L78), [`providers/AccountProvider.tsx:99`](../providers/AccountProvider.tsx#L99), and restored from storage in [`providers/AccountProvider.tsx:183`](../providers/AccountProvider.tsx#L183).
- The wallet address is persisted in plaintext in [`providers/AccountProvider.tsx:103`](../providers/AccountProvider.tsx#L103) and [`providers/AccountProvider.tsx:740`](../providers/AccountProvider.tsx#L740).
- Apple `appAccountToken` values are persisted in plaintext in [`subscriptions/api.ts:77`](../subscriptions/api.ts#L77).
- PII preferences are persisted in plaintext in [`hooks/usePiiSettings.ts:47`](../hooks/usePiiSettings.ts#L47).
- Logout clears some auth keys, but it does not remove `pryv_app_account_token_*` keys because `clearAuthStorage` only removes user-hash, wallet, Thirdweb, and PII-setting keys in [`providers/AccountProvider.tsx:252`](../providers/AccountProvider.tsx#L252).

Repro:

1. Sign in with a wallet and complete Apple subscription initialization.
2. Inspect the app’s `AsyncStorage` container.
3. Confirm presence of `pryv_user_hash_*`, `pryv_active_user_hash`, `walletAddress`, `pryv_app_account_token_*`, and PII settings keys.
4. Sign out and verify the app-account token remains.

Impact:

- A stolen or unlocked device, device malware, or filesystem acquisition can recover stable identity artifacts and billing identifiers.
- The persisted `userHash` is especially sensitive because it is used as the effective user identifier in chat and subscription APIs.
- Residual `appAccountToken` values after logout create cross-session residue that weakens account separation.

Fix:

- Move session artifacts to Keychain / Keystore-backed storage.
- Treat `userHash`, wallet address, and app-account token as sensitive.
- Clear all account-bound storage, including `pryv_app_account_token_*`, on logout and account switch.
- Keep only genuinely low-sensitivity preferences in `AsyncStorage`.

Verify:

- Re-inspect local storage after login/logout.
- Confirm sensitive items now live in secure storage or are no longer persisted.
- Confirm logout clears every account-bound key.

### F-02: Wallet auth material is exposed in query strings, request bodies, and logs

Severity: High  
Confidence: High

Evidence:

- `attachWalletQueryAuth` writes `walletAddress`, `message`, and `signature` into URLs in [`utils/api.ts:110`](../utils/api.ts#L110).
- `AccountProvider` uses query-string auth for `/user-hash` and `/user` in [`providers/AccountProvider.tsx:407`](../providers/AccountProvider.tsx#L407) and [`providers/AccountProvider.tsx:618`](../providers/AccountProvider.tsx#L618).
- `useChatHistory` does the same for `/chat-history` and `/chat` in [`hooks/useChatHistory.ts:331`](../hooks/useChatHistory.ts#L331) and [`hooks/useChatHistory.ts:501`](../hooks/useChatHistory.ts#L501).
- `useChatHistory` logs the full outgoing request URL, headers, and auth object in [`hooks/useChatHistory.ts:347`](../hooks/useChatHistory.ts#L347).
- Prompt submission duplicates `walletAddress`, `authMessage`, and `signature` inside the JSON body even though they are already in headers in [`hooks/useChat.ts:810`](../hooks/useChat.ts#L810) and [`hooks/useChat.ts:831`](../hooks/useChat.ts#L831).
- Release log suppression is optional and only occurs when `EXPO_PUBLIC_DISABLE_CONSOLE=true` in [`app/_layout.tsx:41`](../app/_layout.tsx#L41).
- Stripe dev logging includes wallet address, signed auth message, and user ID in [`services/stripeService.ts:74`](../services/stripeService.ts#L74), [`services/stripeService.ts:97`](../services/stripeService.ts#L97), and [`services/stripeService.ts:320`](../services/stripeService.ts#L320).

Repro:

1. Trigger `/user-hash`, `/user`, or `/chat-history`.
2. Observe request URLs or device logs.
3. Confirm signed auth values are present in URLs and/or structured logs.
4. For prompts, inspect the outgoing request body in a proxy or instrumentation layer and confirm auth duplication.

Impact:

- Signed auth payloads can leak via device logs, proxy logs, crash reporting, network intermediaries, or tooling.
- This is especially problematic for a privacy-positioned app because the client itself broadens exposure of otherwise transient auth artifacts.

Fix:

- Remove auth from query strings entirely.
- Do not duplicate signatures in request bodies when headers already carry them.
- Strip sensitive logging at build time instead of relying on an opt-in environment flag.
- Ban structured logs that contain URLs, headers, auth messages, or signatures.

Verify:

- Confirm request URLs no longer contain auth material.
- Confirm production builds do not emit these logs.
- Confirm proxies only see auth in headers or short-lived session tokens, not URLs and duplicate bodies.

### F-03: Chat-history read and pin flows intentionally fall back to unsigned requests

Severity: High  
Confidence: Medium

Evidence:

- Chat-history fetch falls back to unsigned requests when signing fails in [`hooks/useChatHistory.ts:317`](../hooks/useChatHistory.ts#L317) and [`hooks/useChatHistory.ts:328`](../hooks/useChatHistory.ts#L328).
- Individual chat fetch falls back similarly in [`hooks/useChatHistory.ts:488`](../hooks/useChatHistory.ts#L488) and [`hooks/useChatHistory.ts:498`](../hooks/useChatHistory.ts#L498).
- Pin and unpin operations also fall back to unsigned writes in [`hooks/useChatHistory.ts:603`](../hooks/useChatHistory.ts#L603) and [`hooks/useChatHistory.ts:612`](../hooks/useChatHistory.ts#L612).

Repro:

1. Instrument `signMessage` to throw or return unavailable.
2. Trigger history read, chat read, or pin/unpin.
3. Observe that the client still sends requests with `userId`/`chatId` only.
4. If the backend accepts those requests, the result is unauthorized read/write.

Impact:

- The mobile client is explicitly willing to attempt sensitive operations without wallet proof.
- If the backend does not fail closed, a recovered `userHash` becomes enough to read or mutate chat state.
- Even if the backend currently rejects these calls, the client behavior is a dangerous contract because it normalizes insecure fallback.

Fix:

- Remove unsigned fallbacks for sensitive endpoints.
- Fail closed when signing is unavailable.
- Require signed auth for all history reads and mutations, including push-token registration.

Verify:

- Force signing failure again.
- Confirm the client aborts locally and does not issue network requests.
- Confirm tests cover these failure paths.

### F-04: Android release builds are configured with a debug keystore and no default obfuscation/minification

Severity: High  
Confidence: High

Evidence:

- Release signing uses the debug keystore in [`android/app/build.gradle:110`](../android/app/build.gradle#L110).
- `minifyEnabled` is controlled by a property that defaults to false in [`android/app/build.gradle:115`](../android/app/build.gradle#L115).
- `proguard-rules.pro` contains only minimal keep rules in [`android/app/proguard-rules.pro:10`](../android/app/proguard-rules.pro#L10).
- The Android project also enables the dev-client network inspector in [`android/gradle.properties:52`](../android/gradle.properties#L52).

Repro:

1. Build a release APK/AAB from the current Gradle config.
2. Inspect the signing certificate and minification state.
3. Confirm the artifact is debug-signed and not meaningfully obfuscated by default.

Impact:

- Debug-signed release artifacts are not acceptable for production distribution outside tightly controlled internal workflows.
- Lack of shrinking/obfuscation raises reverse-engineering and tampering risk.
- The current configuration does not meet the baseline expected for a privacy-focused mobile release.

Fix:

- Use a dedicated release signing key or managed app-signing flow.
- Enable R8/Proguard in release by default.
- Tighten release-only flags and remove dev-only instrumentation from production artifacts.

Verify:

- Generate a release artifact and inspect its signing certificate.
- Confirm minification and resource shrinking are active.
- Confirm dev tooling is absent from the production build.

### F-05: Push-token registration is unauthenticated and notification routing trusts unvalidated `chatId` data

Severity: Medium  
Confidence: Medium

Evidence:

- Push-token upload sends `{ userId, expoPushToken }` with no wallet auth in [`providers/NotificationsProvider.tsx:42`](../providers/NotificationsProvider.tsx#L42).
- Notification taps route directly to `/chat` with the provided `chatId` in [`providers/NotificationsProvider.tsx:68`](../providers/NotificationsProvider.tsx#L68).
- The notification handler is configured to always show alerts in [`utils/notifications.ts:33`](../utils/notifications.ts#L33).

Repro:

1. Observe push-token registration after login.
2. Confirm the request body contains `userId` and token but no auth signature.
3. Simulate a push response with arbitrary `chatId` data and observe direct navigation.

Impact:

- If the backend trusts `userId` alone, an attacker with a recovered `userHash` could poison push-token registration or disrupt delivery.
- Unvalidated notification routing can force navigation to attacker-chosen chat IDs.
- If the backend ever sends sensitive notification bodies, the client will display them because alerts are always enabled.

Fix:

- Require signed auth for push-token registration.
- Validate `chatId` format before routing.
- Default to privacy-safe push presentation and keep sensitive content server-side.

Verify:

- Confirm push registration now requires valid wallet-auth proof.
- Confirm malformed `chatId` values are ignored.
- Confirm sensitive push previews are not shown on lock screen by default.

### F-06: Deep-link handling is overly permissive and accepts spoofable navigation events

Severity: Medium  
Confidence: High

Evidence:

- Deep-link routing accepts `payment`, `chat`, `manage`, and legacy Stripe paths without validating source or state in [`app/_layout.tsx:73`](../app/_layout.tsx#L73).
- Native-intent routing passes through any path containing `wallet-callback` or `walletId` and logs the incoming path in [`app/+native-intent.tsx:1`](../app/+native-intent.tsx#L1).
- iOS and Android both register broad custom URL schemes in [`ios/pryv/Info.plist:25`](../ios/pryv/Info.plist#L25) and [`android/app/src/main/AndroidManifest.xml:22`](../android/app/src/main/AndroidManifest.xml#L22).

Repro:

1. Open `pryvapp://chat?chatId=...`, `pryvapp://manage`, `pryvapp://payment/success`, or crafted wallet-callback variants.
2. Observe navigation or payment-success UI without any cryptographic or state validation.

Impact:

- Attackers can spoof payment success/cancel UX, force navigation, or interfere with wallet callback handling.
- This is more damaging in a privacy-focused app because it creates believable social-engineering hooks around wallet and subscription state.

Fix:

- Use a strict host/path allowlist with parameter validation.
- Require expected state/nonce values on wallet and payment callbacks.
- Drop unexpected deep links instead of routing them.

Verify:

- Replay the crafted deep links.
- Confirm unexpected routes and malformed callbacks are rejected.

### F-07: The app lacks screen-capture/app-switcher redaction and any biometric gate for persisted sessions

Severity: Medium  
Confidence: High

Evidence:

- `rg` searches over repo-tracked mobile code found no use of `FLAG_SECURE`, screen-capture prevention, `expo-screen-capture`, `LocalAuthentication`, or secure-store/Keychain wrappers.
- The Android activity contains no secure-window configuration in [`android/app/src/main/java/com/pryv/xyz/MainActivity.kt:14`](../android/app/src/main/java/com/pryv/xyz/MainActivity.kt#L14).
- The iOS app delegate contains no privacy overlay or resign-active redaction logic in [`ios/pryv/AppDelegate.swift:12`](../ios/pryv/AppDelegate.swift#L12).
- Sessions are persisted across launches in `AsyncStorage`, increasing the impact of a device-side privacy failure.

Repro:

1. Login and view a chat.
2. Background the app and inspect the app switcher snapshot.
3. Attempt screenshots or screen recording on sensitive screens.

Impact:

- Chat content, wallet-linked state, and subscription/account data can be exposed in app-switcher previews or screenshots.
- Persisted sessions increase the blast radius on a lost or briefly accessed unlocked device.

Fix:

- Apply Android `FLAG_SECURE` or equivalent screen-capture protection on sensitive screens.
- Add iOS redaction overlays for background/app-switcher transitions.
- Add an optional biometric/lock-screen gate before reopening sensitive screens.

Verify:

- Re-test screenshots, screen recording, and app-switcher previews after the controls ship.

### F-08: Speech-to-text downloads model files from Hugging Face and persists them locally without integrity controls

Severity: Medium  
Confidence: High

Evidence:

- The default speech-model source is Hugging Face in [`lib/speechToText/index.native.ts:17`](../lib/speechToText/index.native.ts#L17).
- Models are stored under `FileSystem.documentDirectory/whisper/` in [`lib/speechToText/index.native.ts:72`](../lib/speechToText/index.native.ts#L72).
- Downloads happen directly via `FileSystem.createDownloadResumable` in [`lib/speechToText/index.native.ts:113`](../lib/speechToText/index.native.ts#L113).

Repro:

1. Trigger speech-to-text initialization on a fresh install.
2. Observe direct outbound traffic to Hugging Face.
3. Inspect the app container and confirm the model persists under the document directory.

Impact:

- This creates a direct third-party network dependency outside Pryv’s controlled backend path.
- The downloaded artifact is not verified against a pinned hash or signature.
- Local persistence of the model increases device storage footprint and privacy-policy complexity.

Fix:

- Route model delivery through Pryv-controlled infrastructure or pin a verified artifact hash.
- Store the model in a cache location with explicit cleanup UX if persistence is not required.
- Document the third-party network flow clearly if it remains.

Verify:

- Re-run initialization and confirm the new source/integrity check behavior.
- Confirm cleanup removes the artifact when expected.

### F-09: Android native build files are ignored from version control, weakening release integrity and auditability

Severity: Medium  
Confidence: High

Evidence:

- The repo ignores the entire Android tree in [` .gitignore:31`](../.gitignore#L31).
- `git check-ignore -v android/app/build.gradle android/app/src/main/AndroidManifest.xml` confirms the Android native project is ignored by `.gitignore`.
- The Android files still exist locally and were reviewable, but they are not part of normal source control.

Repro:

1. Run `git ls-files | rg '^(android/|ios/)'`.
2. Observe that iOS native files are tracked while Android native files are absent.
3. Run `git check-ignore -v android/app/build.gradle`.

Impact:

- Android-specific release and security controls are not subject to normal code review or change tracking.
- This weakens reproducibility and makes it easier for local-only native config drift to affect shipped builds.

Fix:

- Commit the Android native tree, or deterministically generate it in CI with enforced diff checks.
- Treat native build files as first-class reviewed code.

Verify:

- Confirm Android native files are tracked or generated reproducibly with reviewed inputs.

## 5. Remediation Roadmap

### 0–7 days

- Remove unsigned fallbacks from chat-history read/pin operations.
- Stop sending auth material in query strings.
- Remove logs that emit request URLs, headers, auth payloads, wallet addresses, or user IDs.
- Move `userHash`, wallet address, and app-account token storage to Keychain/Keystore-backed storage or stop persisting them.
- Fix Android release signing to use a real release key and enable R8/Proguard by default.
- Require signed auth on `/user/push-token`.

### 1–4 weeks

- Add strict deep-link validation with explicit allowlists and callback-state checks.
- Add notification payload validation and privacy-safe notification presentation rules.
- Add screen-capture prevention and app-switcher redaction.
- Add an optional biometric gate for reopening sensitive screens.
- Decide whether ASR model downloads must be routed through Pryv or can remain direct with integrity verification.
- Commit or deterministically generate Android native project files in CI.

### 1–3 months

- Replace repeated signed-message transport with short-lived mobile session tokens minted after wallet authentication.
- Add automated CI checks for:
  - auth-in-query regressions
  - console logging of sensitive fields
  - debug keystore usage in release
  - missing minification/obfuscation
  - untracked native build files
- Add a mobile SBOM/advisory review step so dependency risk is continuously tracked instead of manually sampled.

## 6. Scorecard (0–5)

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

- The repo resolves `react-native-mmkv` 3.2.0 and a nested 2.12.2 in `package-lock.json`, which are above the affected ranges described in OSV advisory GHSA-fh52-7272-96j8. I did not establish additional current package advisories from primary sources during this session.

