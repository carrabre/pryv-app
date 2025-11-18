# Server Guide: Stripe Deep Links to the Chat Screen

**Audience:** Backend engineers with no prior knowledge of this Expo project

This document explains how to wire the Stripe checkout flow so that, after a
successful payment, Stripe redirects the user straight into the mobile app's
chat screen via a deep link. The client side is already finished; the server
only needs to accept the redirect URLs we send and pass them to Stripe safely.

---

## 1. Mobile Deep-Link Architecture (What Already Exists)

| Item | Location | Details |
| ---- | -------- | ------- |
| URL Scheme | `app.json` → `expo.scheme` | The app registers the custom scheme `pryvapp://` so Stripe can open it after checkout. |
| Link Parser | `app/_layout.tsx` | Centralized listener parses URLs such as `pryvapp://payment/success`, `pryvapp://payment/cancel`, `pryvapp://chat`, and `pryvapp://manage`. When it sees the host `chat`, it executes `router.push('/chat')`. |
| Stripe Client | `services/stripeService.ts` | When the app calls `POST /api/mobile/subscribe-simple`, it includes `successRedirect` and `cancelRedirect`. By default we currently send `pryvapp://payment/success?session_id={CHECKOUT_SESSION_ID}` and `pryvapp://payment/cancel`, but we can point `successRedirect` to `pryvapp://chat?...` if we want Stripe to land directly on chat. |

The takeaway: **any URL that starts with `pryvapp://` and has `chat` as the host
(or `/chat` as the path) will open the chat page inside the app.**

---

## 2. Data the Server Receives From Mobile

`POST /api/mobile/subscribe-simple` now has this shape:

```jsonc
{
  "walletAddress": "0x8173...9018",
  "tier": "basic",          // or pass priceId
  "successRedirect": "pryvapp://chat?session_id={CHECKOUT_SESSION_ID}&source=stripe",
  "cancelRedirect": "pryvapp://payment/cancel"
}
```

Key notes:
- `successRedirect` and `cancelRedirect` are optional on the wire, but the
  mobile app already sends them. Use them if present; otherwise fall back to a
  safe default (e.g., the current web URLs).
- The `{CHECKOUT_SESSION_ID}` placeholder must remain intact when you forward
  it to Stripe—Stripe replaces it with the real ID.

---

## 3. Implementation Steps for the Server

1. **Parse and validate the redirect URLs.**
   ```ts
   const ALLOWED_REDIRECT_PATTERNS = [
     /^pryvapp:\/\//,               // Mobile deep links (chat, payment, manage)
     /^pryv:\/\//,                  // Legacy scheme just in case
     /^https:\/\/pryv\.xyz/,       // Production web fallback
     /^https:\/\/app\.pryv\.xyz/,
     /^http:\/\/localhost(:\d+)?/,  // Dev
     /^http:\/\/127\.0\.0\.1(:\d+)?/
   ];

   function isValidRedirectUrl(url?: string) {
     return Boolean(url && ALLOWED_REDIRECT_PATTERNS.some((pattern) => pattern.test(url)));
   }
   ```

2. **Wire the checkout session:**
   ```ts
   const session = await stripe.checkout.sessions.create({
     mode: 'subscription',
     line_items: [{ price: priceId, quantity: 1 }],
     success_url: isValidRedirectUrl(successRedirect)
       ? successRedirect
       : `${process.env.SERVER_URL}/success?session_id={CHECKOUT_SESSION_ID}`,
     cancel_url: isValidRedirectUrl(cancelRedirect)
       ? cancelRedirect
       : 'https://pryv.xyz/chat?payment=cancelled',
     // ...rest of your fields (customer, trial, metadata, etc.)
   });
   ```

3. **Expose the URL for the mobile app.** The endpoint should continue to
   return `{ sessionId, url }` so the app can open the checkout page in an
   in-app browser.

With this setup, Stripe will redirect straight to
`pryvapp://chat?...` once the payment is successful, immediately placing the
user inside the chat screen. The deep link handler already enforces auth, so
users who somehow are not signed in will be sent back to `login` before chat
loads.

---

## 4. Optional: Customer Portal Return URL

The same validation helper can be reused for the billing portal endpoint:

```ts
app.post('/stripe/create-portal-session', async (req, res) => {
  const { userId, returnUrl } = req.body;

  const session = await stripe.billingPortal.sessions.create({
    customer: stripeCustomerId,
    return_url: isValidRedirectUrl(returnUrl) ? returnUrl : 'https://pryv.xyz/manage',
  });

  res.json({ url: session.url });
});
```

If you pass `returnUrl = "pryvapp://manage"`, the app will route to the manage
screen; use `pryvapp://chat` if you ever want portal exit to land back in chat.

---

## 5. Testing Checklist

1. **Create a checkout session** (dev/staging credentials shown):
   ```bash
   curl -X POST https://<api-host>/api/mobile/subscribe-simple \
     -H "content-type: application/json" \
     -H "x-wallet-address: 0x..." \
     -H "x-auth-sig: <signature>" \
     -H "x-auth-ts: <timestamp>" \
     -d '{
       "walletAddress": "0x8173...9018",
       "tier": "basic",
       "successRedirect": "pryvapp://chat?session_id={CHECKOUT_SESSION_ID}&source=stripe",
       "cancelRedirect": "pryvapp://payment/cancel"
     }'
   ```

2. **Complete a test payment in Stripe** and verify that the browser attempts to
   open `pryvapp://chat?...` after you hit the success screen.

3. **Simulate the deep link directly** to confirm the app reacts correctly:
   ```bash
   # iOS Simulator
   xcrun simctl openurl booted "pryvapp://chat?session_id=test_123&source=stripe"

   # Android Emulator
   adb shell am start -W -a android.intent.action.VIEW \
     -d "pryvapp://chat?session_id=test_123&source=stripe"
   ```

4. **Negative tests:** try sending a disallowed redirect (e.g.
   `https://evil.com`) and ensure the server responds with HTTP 400 and a clear
   error message.

---

## 6. Frequently Asked Questions

- **Do we have to include `session_id` in the deep link?** No, but keeping the
  placeholder lets us log which Stripe session triggered the redirect. The app
  currently ignores it, so feel free to add any query params you need.
- **What if the app isn't running?** iOS/Android will launch it because the
  `pryvapp://` scheme is registered. On cold start, the same handler in
  `app/_layout.tsx` executes.
- **Is authentication handled?** Yes. Deep links only navigate; the app still
  enforces wallet auth before loading chat.

Once these steps are implemented, the backend will complete the final piece of
our deep-link flow, and users will land back in the chat immediately after their
Stripe subscription succeeds.
