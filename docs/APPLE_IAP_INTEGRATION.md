# Apple In-App Purchase Integration (Expo)

This app now ships with Apple auto-renewable subscription support that mirrors the backend contract (`api.pryv.ai`). Use this guide when configuring App Store Connect products and when testing the new `react-native-iap` flow inside the Expo app.

---

## 1. App Store Connect checklist

Create **auto-renewable subscriptions** under the **Pryv** group with these exact identifiers:

| Product | Product ID   | Duration | Price | Tier |
|---------|--------------|----------|-------|------|
| Pryv Basic | `pryv.basic` | 1 Month | \$13.99 | basic |
| Pryv Pro   | `pryv.pro`   | 1 Month | \$29.99 | pro   |

For each product:

1. Complete at least one localization (display name, description, and screenshot) so the product is no longer `Missing Metadata`.
2. Confirm screenshots/text match the pricing above.
3. Set the **subscription group** order with **Pryv Pro** above **Pryv Basic** so upgrades follow Apple’s default tier ordering.

> These product IDs are hard-coded in `subscriptions/constants.ts` and in the backend’s `APPLE_PRODUCT_TIER_MAP`.

---

## 2. Expo app implementation overview

The client uses [`react-native-iap@14`](https://github.com/dooboolab/react-native-iap) inside an Expo Dev Client / EAS build. On iOS, the app will:

1. Call `initConnection()` on startup and fetch metadata for `pryv.basic` and `pryv.pro`.
2. Generate (or load) a stable `appAccountToken` per user hash so App Store Server Notifications can map back to Pryv users.
3. Request purchases with `requestPurchase({ request: { apple: { sku, appAccountToken }}})`.
4. Convert StoreKit 2 transactions to JWS blobs via `getTransactionJwsIOS`.
5. Send the signed transaction to `POST <EXPO_PUBLIC_TEE_ENCLAVE_URL>/apple-iap/verify`.
6. Refresh UI state using `GET <EXPO_PUBLIC_TEE_ENCLAVE_URL>/subscription-status?userId=<hash>&walletAddress=<address>&message=<authMessage>&signature=<signature>` (message format: `Pryv TEE | action=subscription_status | nonce=... | ts=...`).

All entitlement decisions live on the server. The app never trusts a receipt locally—it simply forwards Apple’s signed transaction and renders whatever the backend returns.

---

## 3. Hooks and helpers

| File | Purpose |
|------|---------|
| `hooks/useAppleIapSubscription.ts` | Manages StoreKit connection, purchase listeners, `appAccountToken`, verification, restore, and manage actions. Returns the same shape as the legacy Stripe hook. |
| `hooks/useStripeSubscription.ts` | The original wallet+Stripe flow. Still used on non-iOS platforms and when Apple IAP is disabled. |
| `hooks/useSubscription.ts` | Chooses between Apple (iOS + userId + `EXPO_PUBLIC_APPLE_IAP_ENABLED !== 'false'`) and Stripe. |
| `subscriptions/constants.ts` | Shared metadata for plan names, prices, tier→product mapping. |
| `subscriptions/api.ts` | Thin wrappers for `GET /subscription-status`, `POST /apple-iap/verify`, and `appAccountToken` helpers. |

`UseSubscriptionReturn` now exposes:

- `provider`: `'apple' | 'stripe' | 'unknown'`
- `restorePurchases?: () => Promise<void>`

UI components can show Apple-specific copy or buttons without branching on platform.

---

## 4. UI updates

`/subscription` and `/manage` now read pricing/feature metadata from `subscriptions/constants.ts`. When `provider === 'apple'`, the UI will:

- Label the current provider (“Apple In-App Purchase”).
- Show **Restore Purchases** buttons (wired to `react-native-iap`’s restore APIs + backend verification).
- Open Apple’s subscription management screen instead of the Stripe portal.

On non-iOS builds everything falls back to the previous Stripe deep-link flow.

---

## 5. Environment variables

```
EXPO_PUBLIC_APPLE_IAP_ENABLED=true   # default; set to 'false' to force Stripe even on iOS
EXPO_PUBLIC_APPLE_IAP_ENVIRONMENT=Sandbox
EXPO_PUBLIC_TEE_ENCLAVE_URL=https://dev.pryv.ai
EXPO_PUBLIC_STRIPE_BASIC_PRICE_ID=price_xxx   # still required for Stripe platforms
EXPO_PUBLIC_STRIPE_PRO_PRICE_ID=price_yyy
```

Setting `EXPO_PUBLIC_APPLE_IAP_ENABLED=false` is useful if you need to ship a build before App Store Connect products are ready. The hook will automatically fall back to Stripe in that scenario.

Use `EXPO_PUBLIC_APPLE_IAP_ENVIRONMENT=Sandbox` and `EXPO_PUBLIC_TEE_ENCLAVE_URL=https://dev.pryv.ai` for development and TestFlight. Use `Production` and `https://api.pryv.ai` for App Store release builds. Set the Apple environment explicitly for any release-style local/Xcode build too, so billing verification cannot silently fall back to the wrong Apple environment. The EAS profiles in `eas.json` already set those values explicitly, including a dedicated `testflight` profile for App Store-distributed beta builds.

---

## 6. Testing

1. **Create a StoreKit Configuration** in Xcode with the Pryv products. Point your simulator/dev client to it via `Scheme → Edit Scheme → Run → Options → StoreKit Configuration`.
2. Build an Expo Dev Client (`yarn ios` or `eas build --profile development --platform ios`) for local/native checks, or use `eas build --profile testflight --platform ios` for the real TestFlight sandbox path. Pure Expo Go does **not** bundle the native `react-native-iap` module.
3. Use `https://dev.pryv.ai` for `EXPO_PUBLIC_TEE_ENCLAVE_URL` when testing Apple sandbox purchase verification or restore. Loopback and LAN backends are intentionally rejected by the Apple subscription hook.
4. In the app, sign in, navigate to `/subscription`, and purchase `Pryv Basic` or `Pryv Pro`.
5. After Apple confirms the purchase, the app sends the StoreKit JWS to `/apple-iap/verify`. The backend will return the canonical entitlement JSON, which instantly updates the UI.
6. Test “Restore purchases” by uninstalling/reinstalling or signing out, then using the restore button. You should see the UI refresh without buying again.
7. Monitor backend logs for `/apple-iap/verify` and `/subscription-status` along with App Store Server Notifications.

Important testing boundary:

- Xcode-local StoreKit configuration is supported for UI and native purchase-flow checks.
- Xcode-local StoreKit transactions are not supported for backend receipt verification.
- End-to-end billing verification must use real Apple Sandbox, TestFlight, or App Store transactions.

**Architecture note:** `react-native-iap@14` ships NitroModules. Android stays on React Native's new architecture, but iOS is intentionally pinned to the legacy architecture in this repo because `whisper.rn@0.5.5` does not currently generate a working iOS TurboModule build on React Native 0.79. Nitro still works on iOS through the legacy bridge fallback, so purchases remain functional. After changing native dependencies, regenerate the native projects:

```
expo prebuild --clean   # regenerates ios/android directories with the repo's arch flags
(cd ios && pod install)
yarn ios                # or eas build --profile development --platform ios
```

Skip these steps and the dev client can fail to load updated Nitro/native modules.

The generated iOS project also preserves the In-App Purchase capability through `plugins/withAppleIapCapability.js`, so `expo prebuild --clean` keeps the target metadata aligned with Apple IAP requirements.

---

## 7. Backend alignment (quick reference)

- **Endpoint**: `POST /apple-iap/verify` (called after each Apple transaction or restore).
- **Payload**: `{ userId, walletAddress, authMessage, signature, platform: 'ios', environment, signedTransaction, productId, appAccountToken }`
- **Response**: Same shape as `GET /subscription-status`.
- **ASSN webhook**: Configure App Store Server Notifications v2 to hit `/apple-iap/notifications` in the backend guide so renewals/cancellations sync automatically.

Refer to `docs/APPLE_IAP_INTEGRATION.md` (this file) for app-specific notes and to the server README for backend handling details.
