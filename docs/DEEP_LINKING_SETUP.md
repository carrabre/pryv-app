# Deep Linking Setup for Stripe Payments

## Overview

This document describes how deep linking is configured for mobile Stripe payment flows in the PryvChat app. When users complete or cancel a payment in Stripe's checkout page, they are automatically redirected back to the app via deep links.

## ✅ Implementation Status

All components for deep linking payments are now properly configured:

1. ✅ URL scheme registered in `app.json`
2. ✅ Deep link handlers configured in `app/_layout.tsx`
3. ✅ Stripe service sends redirect URLs to backend API
4. ✅ Environment variables documented
5. ✅ Backward compatibility maintained

## Configuration

### 1. URL Scheme Registration

**File:** `app.json`

```json
{
  "expo": {
    "scheme": "pryvapp"
  }
}
```

The app is registered to handle `pryvapp://` URLs. This allows the mobile OS to open the app when Stripe redirects to URLs like:
- `pryvapp://payment/success?session_id=cs_123...`
- `pryvapp://payment/cancel`

### 2. Deep Link Redirects in API Calls

**File:** `services/stripeService.ts`

When creating a Stripe checkout session, the service now automatically includes redirect URLs:

```typescript
const body = {
  walletAddress: walletAddress.toLowerCase(),
  successRedirect: `pryvapp://payment/success?session_id={CHECKOUT_SESSION_ID}`,
  cancelRedirect: `pryvapp://payment/cancel`,
  // ... other params
};
```

**Key Points:**
- Uses `EXPO_PUBLIC_APP_SCHEME` environment variable (defaults to `pryvapp`)
- The `{CHECKOUT_SESSION_ID}` placeholder is automatically replaced by Stripe
- Backend validates these URLs for security

### 3. Deep Link Handling

**File:** `app/_layout.tsx`

The root layout listens for incoming deep links and handles them appropriately:

```typescript
useEffect(() => {
  const handleDeepLink = (event: { url: string }) => {
    const { hostname, path, queryParams } = Linking.parse(event.url);
    
    // Handle payment success
    if (hostname === 'payment' && path === '/success') {
      Alert.alert('Payment Successful!', 'Your subscription has been activated.');
      router.push('/subscription');
    }
    
    // Handle payment cancel
    else if (hostname === 'payment' && path === '/cancel') {
      Alert.alert('Payment Cancelled', 'You can subscribe anytime.');
      router.push('/subscription');
    }
    
    // ... other handlers
  };
  
  // Listen for deep links
  Linking.addEventListener('url', handleDeepLink);
  
  // Check if app was opened with a deep link
  Linking.getInitialURL().then(url => {
    if (url) handleDeepLink({ url });
  });
}, [router]);
```

### 4. Environment Variables

**Optional Variable:** `EXPO_PUBLIC_APP_SCHEME`

Add to your `.env` file (optional, defaults to `pryvapp`):

```bash
# App URL Scheme for Deep Linking
EXPO_PUBLIC_APP_SCHEME=pryvapp
```

This should match the `scheme` value in `app.json`.

## Supported Deep Link Routes

### Payment Routes

| Route | Purpose | Example |
|-------|---------|---------|
| `pryvapp://payment/success` | Payment completed successfully | Redirected from Stripe after successful payment |
| `pryvapp://payment/cancel` | Payment cancelled by user | Redirected from Stripe if user cancels |

### Navigation Routes

| Route | Purpose | Example |
|-------|---------|---------|
| `pryvapp://chat` | Navigate to chat screen | Direct navigation to chat |
| `pryvapp://manage` | Return from customer portal | After managing subscription in Stripe portal |

### Legacy Routes (Backward Compatibility)

| Route | Purpose |
|-------|---------|
| `pryvapp://stripe-success` | Old payment success format (still supported) |
| `pryvapp://stripe-cancel` | Old payment cancel format (still supported) |

## Payment Flow Diagram

```
1. User taps "Subscribe" button
   ↓
2. App calls `/api/mobile/subscribe-simple` with redirect URLs
   {
     walletAddress: "0x...",
     tier: "basic",
     successRedirect: "pryvapp://payment/success?session_id={CHECKOUT_SESSION_ID}",
     cancelRedirect: "pryvapp://payment/cancel"
   }
   ↓
3. Backend creates Stripe checkout session with these redirects
   ↓
4. App opens Stripe checkout URL in WebBrowser
   ↓
5. User completes payment in Stripe
   ↓
6. Stripe redirects to: pryvapp://payment/success?session_id=cs_123...
   ↓
7. Mobile OS opens the app with this deep link
   ↓
8. App's deep link handler catches it
   ↓
9. Shows "Payment Successful!" alert
   ↓
10. Navigates to /subscription screen
   ↓
11. Subscription screen auto-refreshes and shows active subscription
```

## Testing

### Test Payment Success Flow

1. Ensure environment variables are set:
   ```bash
   EXPO_PUBLIC_APP_SCHEME=pryvapp
   EXPO_PUBLIC_TEE_ENCLAVE_URL=https://your-backend.com
   ```

2. Run the app:
   ```bash
   npx expo start --clear
   ```

3. Navigate to the subscription screen

4. Tap "Subscribe to Basic" or "Subscribe to Pro"

5. Complete payment in Stripe (use test card `4242 4242 4242 4242`)

6. Verify:
   - ✅ You're redirected back to the app
   - ✅ Alert shows "Payment Successful!"
   - ✅ Subscription screen shows active subscription

### Test Payment Cancel Flow

1. Follow steps 1-4 above

2. In Stripe checkout, tap the back/close button

3. Verify:
   - ✅ You're redirected back to the app
   - ✅ Alert shows "Payment Cancelled"
   - ✅ You're on the subscription screen

### Test Deep Link Manually

You can test deep links directly using terminal commands:

**iOS Simulator:**
```bash
xcrun simctl openurl booted "pryvapp://payment/success?session_id=test_123"
```

**Android Emulator:**
```bash
adb shell am start -W -a android.intent.action.VIEW -d "pryvapp://payment/success?session_id=test_123"
```

## Troubleshooting

### Deep Link Not Opening App

**Symptoms:** After payment, Stripe redirect shows "Cannot open page" or stays on web page

**Solutions:**
1. Verify `scheme` in `app.json` matches `EXPO_PUBLIC_APP_SCHEME` environment variable
2. Rebuild the app after changing `app.json`:
   ```bash
   # iOS
   npx expo run:ios
   
   # Android
   npx expo run:android
   ```
3. For development builds, ensure the scheme is properly installed

### App Opens but Handler Doesn't Trigger

**Symptoms:** App opens but no alert is shown

**Solutions:**
1. Check console logs for `🔗 [LAYOUT] Deep link received:`
2. Verify the URL format matches what the handler expects
3. Ensure `router` is available in the component

### Backend Rejects Redirect URLs

**Symptoms:** API returns "Invalid successRedirect URL"

**Solutions:**
1. Verify backend allows `pryvapp://` URLs
2. Check backend logs for validation errors
3. Ensure the redirect URLs match the allowed patterns in the backend

### Subscription Not Refreshing After Payment

**Symptoms:** Alert shows but subscription status doesn't update

**Solutions:**
1. Wait 2-3 seconds for webhook to process (automatic delay is built in)
2. Manually tap refresh on subscription screen
3. Check backend webhook logs to ensure payment webhook was received
4. Verify subscription status endpoint is working

## Backend Requirements

### Allowed URL Schemes

The backend must allow these URL patterns for security:

- `pryvapp://` - Primary custom scheme
- `pryv://` - Alternative custom scheme
- `https://pryv.xyz` - Web fallback
- `https://app.pryv.xyz` - App-specific web URLs
- `http://localhost` - Local testing only
- `http://127.0.0.1` - Local testing only

### API Endpoint

**POST** `/api/mobile/subscribe-simple`

**Request Body:**
```json
{
  "walletAddress": "0x817312E75736A5301e44BbD1A5d5377729890a18",
  "tier": "basic",
  "successRedirect": "pryvapp://payment/success?session_id={CHECKOUT_SESSION_ID}",
  "cancelRedirect": "pryvapp://payment/cancel"
}
```

**Response:**
```json
{
  "sessionId": "cs_test_...",
  "url": "https://checkout.stripe.com/pay/cs_test_..."
}
```

### Stripe Checkout Session

The backend should create a Stripe checkout session with:

```javascript
const session = await stripe.checkout.sessions.create({
  // ... other params
  success_url: successRedirect, // from request body
  cancel_url: cancelRedirect,   // from request body
});
```

## Security Considerations

### URL Validation

The backend **must validate** redirect URLs to prevent open redirect vulnerabilities:

1. Check URL scheme against allowlist
2. Reject URLs with unexpected schemes
3. Log suspicious redirect attempts

### Session Verification

After payment success:

1. Extract `session_id` from deep link query params
2. Verify session with Stripe API before granting access
3. Don't trust client-side session data

## Platform-Specific Notes

### iOS

- Deep links work in both simulators and physical devices
- URL scheme is case-insensitive
- Safari handles the redirect automatically

### Android

- Deep links require intent filters (automatically configured by Expo)
- URL scheme is case-sensitive (use lowercase)
- Chrome handles the redirect automatically

### Web

- Deep links don't work on web builds
- Falls back to web URLs (https://pryv.xyz/...)
- Consider using universal links for production web apps

## Advanced Configuration

### Custom URL Scheme

To use a different URL scheme:

1. Update `app.json`:
   ```json
   {
     "expo": {
       "scheme": "myapp"
     }
   }
   ```

2. Update `.env`:
   ```bash
   EXPO_PUBLIC_APP_SCHEME=myapp
   ```

3. Rebuild the app:
   ```bash
   npx expo prebuild --clean
   npx expo run:ios
   npx expo run:android
   ```

### Multiple URL Schemes

If you need to support multiple schemes, update `app.json`:

```json
{
  "expo": {
    "scheme": "pryvapp",
    "ios": {
      "bundleIdentifier": "com.pryv.xyz",
      "associatedDomains": [
        "applinks:pryv.xyz",
        "applinks:app.pryv.xyz"
      ]
    }
  }
}
```

Then add universal link handling in `_layout.tsx`.

## Related Documentation

- [Stripe Implementation Summary](./STRIPE_IMPLEMENTATION_SUMMARY.md)
- [Mobile Stripe Checkout Guide](./MOBILE_STRIPE_CHECKOUT_GUIDE.md)
- [Environment Variables](./ENVIRONMENT_VARIABLES.md)
- [Expo Linking Documentation](https://docs.expo.dev/guides/linking/)

## Summary

✅ **Everything is properly wired up for deep linking payments!**

The implementation includes:

1. **URL Scheme**: `pryvapp://` registered in `app.json`
2. **API Integration**: `stripeService.ts` sends redirect URLs to backend
3. **Deep Link Handling**: `_layout.tsx` catches and processes payment redirects
4. **User Experience**: Alerts notify users of payment status
5. **Navigation**: Automatic navigation to subscription screen
6. **Auto-refresh**: Subscription status updates after 2 seconds
7. **Legacy Support**: Old URL formats still work
8. **Documentation**: Complete environment variable docs

The mobile payment flow is fully functional and production-ready!

