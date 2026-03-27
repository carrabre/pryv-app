# Apple IAP Integration – Server (`api.pryv.ai`)

This guide shows how to extend the existing Stripe-based subscription stack so the backend treats Apple auto-renewable subscriptions (`pryv.basic`, `pryv.pro`) as first-class citizens. It mirrors the client updates shipped alongside this change (see `docs/APPLE_IAP_INTEGRATION.md` for the Expo specifics).

---

## 0. Products & Tiers

| Product Name | Product ID   | Tier  | Price  | Group |
|--------------|--------------|-------|--------|-------|
| Pryv Basic   | `pryv.basic` | basic | \$13.99 | Pryv |
| Pryv Pro     | `pryv.pro`   | pro   | \$29.99 | Pryv |

Duration: **1 month** auto-renewable subscriptions. Keep `APPLE_PRODUCT_TIER_MAP` in sync:

```python
APPLE_PRODUCT_TIER_MAP = {
    "pryv.basic": "basic",
    "pryv.pro": "pro",
}
```

---

## 1. Public API Contract

### 1.1 `GET /subscription-status`

- Requires wallet-auth query params: `userId`, `walletAddress`, `message`, `signature`.
- `message` format: `Pryv TEE | action=subscription_status | nonce=... | ts=...`.
- Response now includes `provider: 'stripe' | 'apple'` plus Apple-specific metadata in `apple` object if present.
- The mobile app never computes entitlements locally; it calls this endpoint whenever UI needs to know the current tier.

### 1.2 `POST /apple-iap/verify`

Endpoint invoked after StoreKit2 finishes a purchase or restore.

```jsonc
{
  "userId": "0xUSER_OR_HASH",
  "platform": "ios",
  "environment": "Sandbox" | "Production",
  "signedTransaction": "<JWS from StoreKit getTransactionJwsIOS>",
  "productId": "pryv.pro",
  "appAccountToken": "uuid-from-client"
}
```

**Response** = same JSON blob as `GET /subscription-status` (call `check_user_has_active_subscription(userId)` after persisting).

Client behaviour:
- Sends `appAccountToken` for both purchases and restores so ASSN v2 webhooks can map `originalTransactionId` back to the user.
- Expects HTTP 4xx with `{ "error": "..." }` when verification fails.

---

## 2. Configuration / Secrets

Add the following env vars to your server deployment:

```
APPLE_IAP_ENABLED=true
APPLE_APP_BUNDLE_ID=ai.pryv...
APPLE_APP_ID=1234567890
APPLE_ENV_DEFAULT=Production

# App Store Server API credentials
APPLE_IAP_KEY_ID=...
APPLE_IAP_ISSUER_ID=...
APPLE_IAP_PRIVATE_KEY='-----BEGIN PRIVATE KEY-----\n...\n-----END PRIVATE KEY-----'
```

Uses:
- Build JWTs for App Store Server API (`/inApps/v1/history` etc.).
- Pick the default Apple verification environment for the server.
- Feature-flag rollout (`APPLE_IAP_ENABLED`).

Operational note:

- Use `APPLE_ENV_DEFAULT=Sandbox` only for local or dedicated sandbox deployments.
- Use `APPLE_ENV_DEFAULT=Production` for deployed production backends.
- TestFlight purchases still arrive as sandbox transactions, so the mobile build should send `Sandbox` during TestFlight testing even when the backend is otherwise production-like.

---

## 3. Helper Module (`apple_iap.py`)

Create a dedicated helper so API handlers stay slim.

```python
@dataclass
class AppleEntitlement:
    provider: str  # always "apple"
    subscription_id: str          # latest transactionId
    original_transaction_id: str  # stable identifier for the subscription
    product_id: str               # e.g., pryv.pro
    tier: str                     # mapped via APPLE_PRODUCT_TIER_MAP
    status: str                   # "active" | "canceled"
    current_period_start_ms: int
    current_period_end_ms: int
    environment: str              # Sandbox / Production
    raw_signed_transaction: str
```

Core helpers:

1. `verify_jws_and_decode(signed_tx)`  
   - Download Apple public keys (cache them for ~1h).  
   - Verify the JWS signature + decode payload.
2. `normalize_from_signed_transaction(signed_tx, product_id, tier_map, environment)`  
   - Map `status` to `"active"` if `SUBSCRIBED`, `IN_GRACE_PERIOD`, or `IN_BILLING_RETRY`; otherwise `"canceled"`.  
   - Convert Apple timestamps (ms since epoch) to integers.  
   - Return an `AppleEntitlement`.
3. `fetch_latest_apple_entitlement(original_transaction_id)`  
   - Call App Store Server API `GET /inApps/v1/history/{originalTransactionId}` (and `/subscriptions/{transactionId}` if necessary).  
   - Normalize to `AppleEntitlement`. Used when local data is stale or after receiving ASSN notifications.

---

## 4. Persistence Schema

Extend the JSON blob you already store (e.g., in Pinata / DB) to include:

```jsonc
{
  "provider": "apple",
  "subscription_id": "1000000001234567",
  "original_transaction_id": "1000000001234500",
  "plan_id": "pryv.pro",
  "tier": "pro",
  "status": "active",
  "current_period_start": 1735699200000,
  "current_period_end": 1738291200000,
  "apple": {
    "environment": "Production",
    "recent_notification_type": "INITIAL_BUY",
    "last_signed_transaction": "<JWS payload>",
    "app_account_token": "uuid-from-client"
  },
  "...existing-stripe-fields-stay-here...": true
}
```

Backwards compatibility:
- If `provider` missing, treat as `"stripe"`.
- Keep `ui_state`, `has_subscription`, `tier`, `plan_id`, etc. for consumers that expect the legacy shape.

`save_user_subscription(...)` signature should now accept:

```python
save_user_subscription(
    user_id: str,
    subscription_id: str,
    status: str,
    webhook_data: dict,
    provider: str = "stripe",
    original_transaction_id: str | None = None,
    tier: str | None = None,
    plan_id: str | None = None,
)
```

---

## 5. `/apple-iap/verify` Handler

Pseudo-code sketch:

```python
@app.post("/apple-iap/verify")
def verify_apple_iap():
    if os.getenv("APPLE_IAP_ENABLED", "false").lower() != "true":
        return {"error": "Apple IAP not enabled"}, 503

    body = request.get_json(force=True)
    user_id = body.get("userId")
    signed_tx = body.get("signedTransaction")
    product_id = body.get("productId")
    environment = body.get("environment") or "Production"
    app_account_token = body.get("appAccountToken")

    if not all([user_id, signed_tx, product_id]):
        return {"error": "userId, signedTransaction, and productId are required"}, 400

    entitlement = normalize_from_signed_transaction(
        signed_tx,
        product_id,
        APPLE_PRODUCT_TIER_MAP,
        environment,
    )

    save_user_subscription(
        user_id=user_id,
        subscription_id=entitlement.subscription_id,
        status=entitlement.status,
        webhook_data={
            "environment": entitlement.environment,
            "recent_notification_type": "INITIAL_BUY",
            "last_signed_transaction": entitlement.raw_signed_transaction,
            "app_account_token": app_account_token,
        },
        provider=entitlement.provider,
        original_transaction_id=entitlement.original_transaction_id,
        tier=entitlement.tier,
        plan_id=entitlement.product_id,
    )

    status = check_user_has_active_subscription(user_id)
    status["provider"] = "apple"
    return status, 200
```

Error handling:
- Catch `ValueError` from invalid receipts, return 400 with message.
- Log via existing `dbg_stripe`/`dbg_iap` helpers for observability.

---

## 6. `check_user_has_active_subscription`

Enhance the existing helper:

1. Load stored subscription (`get_user_subscription(user_id)`).
2. Infer `provider = record.get("provider") or "stripe"`.
3. When provider is `"apple"`:
   - If `current_period_end` missing or older than ~6 hours, call `fetch_latest_apple_entitlement(original_transaction_id)` to refresh.
   - After refreshing, call `save_user_subscription(...)` with `recent_notification_type="REFRESH"`.
4. Determine `has_subscription` and `ui_state` using the unified data (Apple statuses map to the same UI states as Stripe).

Status mapping example:

| Apple Status        | Internal status | `has_subscription` |
|---------------------|-----------------|--------------------|
| `SUBSCRIBED`        | `active`        | `true`             |
| `IN_GRACE_PERIOD`   | `active`        | `true`             |
| `IN_BILLING_RETRY`  | `active`        | `true`             |
| `EXPIRED`           | `canceled`      | `false`            |
| `GRACE_PERIOD_EXPIRED` | `canceled`   | `false`            |

---

## 7. App Store Server Notifications (ASSN v2)

Expose a webhook to keep records in sync even when the user manages subscriptions via Apple settings.

```
POST /apple-iap/notifications
Body:
  { "signedPayload": "<JWS>" }
```

Handler outline:

1. Verify the JWS with Apple root certificates.
2. Extract `notificationType`, `subtype`, `data.originalTransactionId`, `data.appAccountToken`, `data.signedTransactionInfo.signedTransaction`.
3. Resolve `userId` via:
   - App account token lookup (`app_account_token` stored when user buys).
   - Fallback: search stored subscription by `original_transaction_id`.
4. Call `fetch_latest_apple_entitlement(originalTransactionId)` to get the canonical state.
5. Save via `save_user_subscription(...)` with `recent_notification_type` set to `notificationType`.
6. Trigger reward/minting logic if `notificationType` indicates a successful renewal (e.g., `DID_RENEW`, `DID_RECOVER`).
7. Return `{ "ok": true }`.

ASSN ensures cancellations, upgrades, and billing retries propagate without the app needing to open.

---

## 8. Minting / Rewards

Wherever Stripe subscriptions previously triggered `process_subscription_award(...)`, pass through the provider + tier from the stored record. Apple renewals should mint the same benefits as Stripe.

---

## 9. Testing Checklist

1. **Sandbox purchase**  
   - Use StoreKit configuration + iOS dev client.  
   - Complete purchase; confirm `/apple-iap/verify` logs and `subscription-status` returns `provider: "apple"`.
2. **Restore**  
   - Call `getAvailablePurchases` on the client (Restore button).  
   - Backend should treat it as `INITIAL_BUY` if first time, `DID_RENEW` otherwise.
3. **Expiration flow**  
   - In App Store Connect > Subscriptions > Sandbox testers, set expiration / billing retry and observe ASSN webhook updating the record.
4. **Downgrade**  
   - Change from Pro → Basic in Apple UI.  
   - ASSN should send `DID_CHANGE_RENEWAL_PREF`; refresh entitlement to store `plan_id="pryv.basic"`.
5. **Stripe regression**  
   - Existing Stripe checkout flow should still work on Android/desktop builds (provider defaults to `"stripe"`).

---

## 10. Reference Links

- Apple: [App Store Server API](https://developer.apple.com/documentation/appstoreserverapi)
- Apple: [StoreKit 2 JWS documentation](https://developer.apple.com/documentation/storekit/in-app_purchase/validating_receipts)
- Apple: [App Store Server Notifications v2](https://developer.apple.com/documentation/appstoreservernotifications)
- Client: `docs/APPLE_IAP_INTEGRATION.md` (Expo specifics)
- Backend: this document (`docs/APPLE_IAP_SERVER_GUIDE.md`)

With this checklist in place, the backend remains the single source of truth for entitlements irrespective of whether the user subscribed via Stripe or natively through Apple.
