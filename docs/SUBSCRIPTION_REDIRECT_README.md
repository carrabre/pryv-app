# Subscription Success Redirect README

Instructions for backend services on how to return users to the PryvChat mobile app once a Stripe subscription checkout succeeds.

## TL;DR

- The app owns the deep link scheme (`pryvapp://`) and expects to be redirected to `pryvapp://payment/success?session_id={CHECKOUT_SESSION_ID}` when checkout completes.
- Always validate redirect URLs that come from the client before handing them to Stripe.
- Inject the validated URLs into Stripe’s `success_url` / `cancel_url` when creating a checkout session.
- After the redirect fires, the app shows a success alert, navigates to `/subscription`, and calls `/subscription-status` with wallet auth fields to refresh the UI.

---

## Deep Link Contract

| Purpose | URL Template | Notes |
|---------|--------------|-------|
| Successful subscription | `pryvapp://payment/success?session_id={CHECKOUT_SESSION_ID}` | `{CHECKOUT_SESSION_ID}` is replaced by Stripe automatically. The `session_id` query param is required so the backend can verify the checkout session if needed. |
| Cancelled checkout | `pryvapp://payment/cancel` | Optional but recommended, as the app automatically routes the user back to the Subscription screen. |

**Scheme**: `pryvapp` (defaults to `process.env.EXPO_PUBLIC_APP_SCHEME` inside the app).  
**Host**: `payment`  
**Path**: `/success` (or `/cancel`)  
**Query Parameters**: `session_id` (required on success), plus any optional flags you need (e.g., `source=stripe-mobile`).

The handler lives in `app/_layout.tsx` and listens for URLs that match the signatures above. No other structure will trigger the automatic navigation.

---

## Backend Responsibilities

### 1. Accept redirect hints from the app

When the client calls `/api/mobile/subscribe-simple`, it already sends `successRedirect` and `cancelRedirect` values in the body:

```json
{
  "walletAddress": "0x123...",
  "tier": "basic",
  "successRedirect": "pryvapp://payment/success?session_id={CHECKOUT_SESSION_ID}",
  "cancelRedirect": "pryvapp://payment/cancel"
}
```

If you prefer to manage redirect URLs server-side, you can ignore what the client sends and build the URLs yourself, but **they must match the contract above**.

### 2. Validate redirect URLs

Before creating a Stripe checkout session:

1. Parse the incoming URLs.
2. Ensure the scheme matches the allowlist (`pryvapp`, `pryv`, `https://pryv.xyz`, `https://app.pryv.xyz`, `http://localhost`, `http://127.0.0.1`).
3. Confirm a `session_id` placeholder is present in the success redirect so Stripe can inject the actual value.
4. Reject any unknown schemes to prevent open-redirect attacks.

### 3. Pass the deep links to Stripe

Example (Node/Stripe SDK):

```ts
const session = await stripe.checkout.sessions.create({
  mode: 'subscription',
  customer: customerId,
  line_items: [{ price: priceId, quantity: 1 }],
  success_url: successRedirect, // e.g. pryvapp://payment/success?session_id={CHECKOUT_SESSION_ID}
  cancel_url: cancelRedirect,   // e.g. pryvapp://payment/cancel
});
```

Stripe replaces `{CHECKOUT_SESSION_ID}` with the real session ID before redirecting the user.

### 4. (Optional) Verify the session on the backend

When the mobile app receives the deep link, it forwards the `session_id` to your backend if you expose an endpoint for verification. A common pattern:

1. App receives `pryvapp://payment/success?session_id=cs_test_123`.
2. Frontend alerts the user and navigates to `/subscription`.
3. Subscription screen calls `GET /subscription-status?userId={hashedUser}&walletAddress={address}&message={authMessage}&signature={signature}`.
4. Backend checks its Stripe webhooks or verifies the checkout session server-to-server.

This keeps the client stateless and prevents tampering.

---

## Example Flow

1. User taps “Subscribe” in the app.
2. App calls your `/subscribe-simple` endpoint with wallet info and redirect templates.
3. Backend validates the redirect URLs and creates a Stripe Checkout session using them.
4. App opens `session.url` inside an in-app browser (via Expo `WebBrowser`).
5. User completes payment → Stripe redirects to `pryvapp://payment/success?session_id=cs_test_123`.
6. Mobile OS hands the deep link to PryvChat, which:
   - Shows “Payment Successful!”
   - Navigates to `/subscription`
  - Calls `/subscription-status` (with wallet auth fields) so the UI reflects the new tier.

---

## Testing the Redirect

### Use Stripe Test Mode

1. Start the app (`npx expo start`).
2. Open the subscription screen and begin a checkout.
3. Complete payment using `4242 4242 4242 4242`.
4. Confirm you’re sent back to the app and see the success alert.

### Manually Invoke the Deep Link

If you want to bypass Stripe entirely while testing:

```bash
# iOS simulator
xcrun simctl openurl booted "pryvapp://payment/success?session_id=test_manual"

# Android emulator
adb shell am start -W -a android.intent.action.VIEW -d "pryvapp://payment/success?session_id=test_manual"
```

---

## Frequently Asked Questions

**Q: Can the backend force navigation somewhere else after success?**  
A: Yes—add extra query params (`target=manage`, etc.) and extend the handler in `app/_layout.tsx` to branch on them. The default contract always routes to `/subscription`.

**Q: What if the user does not return to the app?**  
A: Rely on Stripe webhooks to mark the subscription active in your database. The deep link is purely a UX nicety.

**Q: Do we need universal links?**  
A: Not today. The app only expects the custom scheme. If you later add `https://` universal links, update this README with the new contract.

---

Following the contract above ensures that every successful subscription checkout ends inside the PryvChat app with the subscription status refreshed automatically.
