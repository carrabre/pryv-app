# Stripe Mobile Checkout Implementation Summary

## ✅ Implementation Complete

All components of the mobile Stripe checkout flow have been successfully implemented.

---

## 📁 Files Created

### 1. Documentation
- **`docs/MOBILE_STRIPE_CHECKOUT_GUIDE.md`** - Complete implementation guide with examples, troubleshooting, and backend setup instructions

### 2. Core Services
- **`services/stripeService.ts`** - Stripe API integration service with:
  - `signAuthMessage()` - Creates wallet signatures for authentication
  - `createCheckoutSession()` - Creates Stripe checkout sessions
  - `openStripeCheckout()` - Opens checkout in browser
  - `getSubscriptionStatus()` - Fetches current subscription
  - `openCustomerPortal()` - Opens Stripe customer portal

### 3. Hooks
- **`hooks/useSubscription.ts`** - REPLACED with new Stripe-based implementation
  - Maintains backward compatibility with existing code
  - Adds `subscribe()` and `manageSubscription()` actions
  - Uses wallet signature authentication

### 4. UI Components
- **`screens/SubscriptionScreen.tsx`** - Complete subscription UI with:
  - Pricing plan cards (Basic/Pro)
  - Current subscription status display
  - Subscribe and manage buttons
  - Wallet connection prompt
  - Loading and error states

### 5. Routes
- **`app/subscription.tsx`** - Subscription route

---

## 📝 Files Modified

### 1. App Layout (`app/_layout.tsx`)
- Added deep link listener for Stripe redirects
- Handles `stripe-success` and `stripe-cancel` URLs
- Added subscription route to Stack navigator
- Shows alerts on payment success/cancel

### 2. Settings Screen (`app/manage.tsx`)
- Updated "Upgrade to Pro" button to navigate to `/subscription` screen
- Updated `useSubscription` hook to use new Stripe-based implementation with wallet signature auth

### 3. App Config (`app.json`)
- Added description documenting deep link scheme for Stripe redirects
- Existing scheme: `com.pryv.xyz`

---

## 🔧 Environment Variables Required

Add these to your `.env` file (or create it if it doesn't exist):

```bash
# Backend API URL - uses your existing TEE enclave URL
EXPO_PUBLIC_TEE_ENCLAVE_URL=https://your-backend-domain.com

# App deep link scheme (defaults to 'com.pryv.xyz')
EXPO_PUBLIC_APP_SCHEME=com.pryv.xyz

# Optional: Stripe price IDs for hardcoded plans
EXPO_PUBLIC_STRIPE_BASIC_PRICE_ID=price_xxx
EXPO_PUBLIC_STRIPE_PRO_PRICE_ID=price_yyy
```

---

## 🚀 How to Use

### For Users

1. **Navigate to subscription page**:
   - From settings/manage screen, tap "Upgrade to Pro"
   - Or navigate directly to `/subscription`

2. **Select a plan**:
   - Choose Basic or Pro plan
   - Tap "Subscribe Now"

3. **Complete payment**:
   - Browser opens with Stripe checkout page
   - Enter payment details
   - Complete purchase

4. **Return to app**:
   - After payment, you'll be redirected back to the app
   - Alert confirms subscription activation
   - Status updates automatically

5. **Manage subscription**:
   - View current plan in settings or subscription page
   - Tap "Manage Subscription" to update payment method or cancel

### For Developers

```typescript
import { useSubscription } from '@/hooks/useSubscription';
import { useAccount } from '@/providers/AccountProvider';

function MyComponent() {
  const { account } = useAccount();
  const { 
    subscription, 
    isSubscribed, 
    loading, 
    subscribe, 
    manageSubscription 
  } = useSubscription({
    walletAddress: account?.address,
    signMessage: account ? (msg) => account.signMessage({ message: msg }) : undefined,
    enabled: !!account,
  });

  const handleUpgrade = async () => {
    await subscribe({ tier: 'pro' });
  };

  return (
    <View>
      {isSubscribed ? (
        <Text>Active: {subscription?.tier}</Text>
      ) : (
        <Button onPress={handleUpgrade}>Subscribe</Button>
      )}
    </View>
  );
}
```

---

## 🔐 Authentication Flow

The implementation uses wallet signature authentication (matching your existing EIP-191 flow):

1. **Message Format**: `pryv-auth:${walletAddress}:${timestamp}`
2. **Signature**: Uses Thirdweb's `account.signMessage()`
3. **Headers Sent**:
   - `x-wallet-address`: User's wallet address (lowercase)
   - `x-auth-sig`: Signature
   - `x-auth-ts`: Timestamp (5-minute validity window)

This is the same authentication used throughout your app, ensuring consistency.

---

## 🔗 Deep Link Configuration

Your app is configured to handle these deep links:

- **Success**: `com.pryv.xyz://stripe-success?session_id={CHECKOUT_SESSION_ID}`
- **Cancel**: `com.pryv.xyz://stripe-cancel`

Make sure your backend Stripe checkout session uses these URLs:

```typescript
const session = await stripe.checkout.sessions.create({
  // ... other config
  success_url: 'com.pryv.xyz://stripe-success?session_id={CHECKOUT_SESSION_ID}',
  cancel_url: 'com.pryv.xyz://stripe-cancel',
});
```

---

## 📱 Testing

### Required Backend Endpoints

Your backend must implement these endpoints:

1. **`POST /api/mobile/subscribe-simple`**
   - Creates Stripe checkout session
   - Validates wallet signature
   - Returns `{ sessionId, url }`

2. **`GET /api/mobile/subscription-status?walletAddress={address}`**
   - Returns current subscription status
   - Validates wallet signature
   - Returns `{ hasSubscription, status, tier, periodEnd, ... }`

3. **`POST /api/mobile/create-portal-session`**
   - Creates Stripe customer portal session
   - Validates wallet signature
   - Returns `{ url }`

### Test the Flow

1. **Connect wallet** in the app
2. **Navigate** to `/subscription`
3. **Tap** "Subscribe Now" on a plan
4. **Verify** browser opens with Stripe checkout
5. **Use test card**: `4242 4242 4242 4242`
6. **Complete** checkout
7. **Verify** deep link returns you to app
8. **Check** subscription status updates

### Test Deep Links Manually

```bash
# iOS Simulator
xcrun simctl openurl booted "com.pryv.xyz://stripe-success?session_id=test123"

# Android Emulator
adb shell am start -W -a android.intent.action.VIEW -d "com.pryv.xyz://stripe-success?session_id=test123"
```

---

## 🎯 Backward Compatibility

The new `useSubscription` hook maintains backward compatibility:

- ✅ Still exports `status` object (legacy format)
- ✅ Still exports `isLoading` flag
- ✅ Works with existing `manage.tsx` code
- ✅ Adds new `subscribe()` and `manageSubscription()` methods
- ✅ Adds new `subscription` object with Stripe-specific fields

Existing code using the old hook will continue to work without changes.

---

## 🐛 Troubleshooting

### Subscription Status Not Loading

**Check**:
1. Backend endpoint `/api/mobile/subscription-status` exists
2. Wallet is connected (`account?.address` is defined)
3. `signMessage` function is provided to hook
4. Console logs show request being made

### Deep Links Not Working

**Check**:
1. `app.json` has correct `scheme` configured
2. Backend uses correct success/cancel URLs
3. Deep link listener is active in `app/_layout.tsx`
4. Test deep links manually (see Testing section)

### Checkout Session Fails

**Check**:
1. Backend endpoint `/api/mobile/subscribe-simple` exists
2. Backend has valid Stripe API keys
3. Price IDs exist in Stripe dashboard
4. Wallet signature is valid (5-minute window)

---

## 📚 Additional Resources

- **Complete Guide**: `docs/MOBILE_STRIPE_CHECKOUT_GUIDE.md`
- **Stripe Dashboard**: https://dashboard.stripe.com
- **Test Cards**: https://stripe.com/docs/testing

---

## 🎉 Next Steps

1. **Configure environment variables** in your `.env` file
2. **Ensure backend endpoints** are implemented and accessible
3. **Test the complete flow** with Stripe test mode
4. **Update pricing plans** in `screens/SubscriptionScreen.tsx` if needed
5. **Configure Stripe webhooks** for production

Your mobile Stripe checkout flow is now fully integrated and ready to use! 🚀

