# Apple IAP Local `5002` Diagnosis

Date: March 16, 2026

## Classified outcome

`Backend Apple IAP disabled on local 5002`

## What was tested

- Target backend from `.env`: `http://127.0.0.1:5002`
- Local endpoint probe script: `node scripts/diagnose-apple-iap-local.mjs`
- iOS simulator dev-client run against Metro on port `8081`
- Existing local StoreKit simulator configuration

## Evidence

### 1. The backend itself reports Apple IAP is disabled

`node scripts/diagnose-apple-iap-local.mjs` returned:

- `GET /user-hash` -> `403 {"error":"Failed to verify."}`
- `GET /subscription-status` with `action=subscription_status` -> `403 {"code":"SIGNATURE_INVALID","error":"Invalid wallet auth"}`
- `GET /subscription-status` with `action=subscription_status_read` -> `403 {"code":"ACTION_MISMATCH","error":"Invalid wallet auth"}`
- `POST /apple-iap/verify` -> `503 {"error":"Apple IAP not enabled"}`

That is enough to classify the local backend as not Apple-IAP-ready. The Apple verify route is present, but it exits before transaction verification because the feature is disabled.

### 2. The client will not show Apple plans unless the backend approves product IDs

The iOS subscription hook explicitly empties the product catalog when `approvedProductIds.length === 0` in [hooks/useAppleIapSubscription.ts](/Users/REDACTED/Documents/GitHub/expo-starter/hooks/useAppleIapSubscription.ts#L492).

That means a free user only sees plans when `/subscription-status` returns backend-approved Apple product IDs. If local `5002` is not Apple-enabled, the leading failure mode is a backend contract/config gap, not a StoreKit SKU mismatch.

### 3. StoreKit product identifiers already match the client constants

The client expects:

- `pryv.basic` in [subscriptions/constants.ts](/Users/REDACTED/Documents/GitHub/expo-starter/subscriptions/constants.ts#L21)
- `pryv.pro` in [subscriptions/constants.ts](/Users/REDACTED/Documents/GitHub/expo-starter/subscriptions/constants.ts#L21)

The simulator StoreKit file contains the same identifiers:

- `pryv.basic` in [ios/storekit.storekit](/Users/REDACTED/Documents/GitHub/expo-starter/ios/storekit.storekit#L102)
- `pryv.pro` in [ios/storekit.storekit](/Users/REDACTED/Documents/GitHub/expo-starter/ios/storekit.storekit#L130)

So the repo does not show an obvious client-vs-StoreKit product ID mismatch.

### 4. The simulator scheme already points at the local StoreKit file

The `PryvChat` scheme references `../storekit.storekit` in [ios/pryv.xcodeproj/xcshareddata/xcschemes/PryvChat.xcscheme](/Users/REDACTED/Documents/GitHub/expo-starter/ios/pryv.xcodeproj/xcshareddata/xcschemes/PryvChat.xcscheme#L63).

That makes a missing StoreKit configuration unlikely as the primary cause for this local diagnosis.

## App reproduction note

The in-app reproduction did launch successfully in the simulator, but it did not reach the subscription-status / product-loading branch because wallet auth hydration failed first.

Observed Metro logs:

- `AutoConnect timeout: 8000ms limit exceeded.`
- `Wallet auto-connect timed out`
- `Cached auth session is stale; clearing local auth state`
- Subscription provider remained disabled because there was no active account signer

As a result, this session never produced:

- `[IAP] Direct /subscription-status payload`
- `[IAP] Initializing StoreKit connection…`
- `[IAP] Fetched StoreKit products:`

That auth-bootstrap failure is real, but it is secondary to the root classification above. Even with valid auth, local `5002` currently rejects Apple verification because Apple IAP is disabled.

## Conclusion

For local `.env` target `http://127.0.0.1:5002`, the most defensible root cause is:

`Backend Apple IAP disabled on local 5002`

The fastest next confirmation, once backend access is available, is to enable Apple IAP on `5002` and verify that free-user `/subscription-status` responses include `appleIapContext.productIds`. Until then, the current client is expected to show no Apple plans for that environment.
