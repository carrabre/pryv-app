# Subscription Redirect Contract

This guide documents how Stripe-based mobile checkout should return users to the Pryv app.

## Current app behavior

After a successful Stripe checkout:

- the app is reopened by deep link
- the user is routed back into the subscription experience
- the app refreshes subscription status from the backend

The same subscription UI also supports:

- Apple IAP management on iOS
- Stripe portal management for Stripe-billed users

## Supported success and cancel URLs

Use these redirect templates:

| Purpose | URL |
| --- | --- |
| Success | `pryvapp://payment/success?session_id={CHECKOUT_SESSION_ID}` |
| Cancel | `pryvapp://payment/cancel` |

Notes:

- The default app scheme is `pryvapp`.
- The scheme can also be overridden via `EXPO_PUBLIC_APP_SCHEME`.
- The `session_id` placeholder should be preserved in the success URL so Stripe can inject the real checkout session ID.

## Where the app handles this

- Deep-link handling starts in `app/_layout.tsx`.
- The subscription UI lives in `screens/SubscriptionScreen.tsx`.
- Stripe browser and portal flows are launched from `services/stripeService.ts` and subscription hooks.

## Backend responsibilities

### 1. Validate redirect URLs

Before passing redirects to Stripe:

- parse the incoming values
- allow only approved schemes and hosts
- reject unknown or malformed redirects
- ensure the success URL contains `{CHECKOUT_SESSION_ID}`

### 2. Create the checkout session

Typical payload from the app includes:

```json
{
  "walletAddress": "0xabc...",
  "tier": "basic",
  "successRedirect": "pryvapp://payment/success?session_id={CHECKOUT_SESSION_ID}",
  "cancelRedirect": "pryvapp://payment/cancel"
}
```

Stripe session example:

```ts
const session = await stripe.checkout.sessions.create({
  mode: 'subscription',
  customer: customerId,
  line_items: [{ price: priceId, quantity: 1 }],
  success_url: successRedirect,
  cancel_url: cancelRedirect,
});
```

### 3. Keep entitlements server-owned

After the user returns to the app:

- the app refreshes subscription status from the backend
- the backend should decide the canonical entitlement state
- Stripe webhooks should remain the source of billing truth

## End-to-end flow

1. User taps a paid plan.
2. App requests a Stripe checkout session.
3. Backend validates redirects and creates Stripe Checkout.
4. App opens the returned checkout URL.
5. Stripe redirects to `pryvapp://payment/success?...`.
6. App returns to subscription UI and refreshes status.

## Manual testing

### iOS simulator

```bash
xcrun simctl openurl booted "pryvapp://payment/success?session_id=test_manual"
```

### Android emulator

```bash
adb shell am start -W -a android.intent.action.VIEW -d "pryvapp://payment/success?session_id=test_manual"
```

## Important caveats

- The app currently relies on custom-scheme deep links rather than universal links.
- Deep-link validation should remain strict on the backend and in the app.
- Stripe and Apple billing can coexist in the product, but a single user's entitlement should still resolve to one backend-owned source of truth.
