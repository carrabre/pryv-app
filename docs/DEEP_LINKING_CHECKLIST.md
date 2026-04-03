# Deep Linking Verification Checklist

Use this checklist to verify that deep linking for Stripe payments is properly configured.

## ✅ Configuration Checklist

### 1. App Configuration

- [x] **URL Scheme in app.json**
  - File: `app.json`
  - Setting: `"scheme": "pryvapp"`
  - Status: ✅ Configured

### 2. Environment Variables

- [ ] **EXPO_PUBLIC_APP_SCHEME** (Optional)
  - File: `.env`
  - Value: `EXPO_PUBLIC_APP_SCHEME=pryvapp`
  - Status: ⚠️ Optional (defaults to `pryvapp`)

- [ ] **EXPO_PUBLIC_TEE_ENCLAVE_URL** (Required)
  - File: `.env`
  - Value: `EXPO_PUBLIC_TEE_ENCLAVE_URL=https://your-backend.com`
  - Status: ⚠️ Verify this is set

### 3. Service Layer

- [x] **Stripe Service Sends Redirects**
  - File: `services/stripeService.ts`
  - Lines: 84-87
  - What: Sends `successRedirect` and `cancelRedirect` to backend API
  - Status: ✅ Implemented

### 4. Deep Link Handling

- [x] **Root Layout Handler**
  - File: `app/_layout.tsx`
  - Lines: 30-117
  - What: Listens for deep links and routes appropriately
  - Status: ✅ Implemented

### 5. Supported Routes

- [x] `pryvapp://payment/success` - Payment completed
- [x] `pryvapp://payment/cancel` - Payment cancelled
- [x] `pryvapp://chat` - Navigate to chat
- [x] `pryvapp://manage` - Return from customer portal
- [x] `pryvapp://stripe-success` - Legacy success (backward compatibility)
- [x] `pryvapp://stripe-cancel` - Legacy cancel (backward compatibility)

## 🧪 Testing Checklist

### Test 1: Environment Setup

```bash
# 1. Check if .env file exists
ls -la .env

# 2. Verify required variables are set
cat .env | grep EXPO_PUBLIC_TEE_ENCLAVE_URL

# 3. (Optional) Verify app scheme
cat .env | grep EXPO_PUBLIC_APP_SCHEME
```

**Expected:**
- `.env` file exists
- `EXPO_PUBLIC_TEE_ENCLAVE_URL` is set to your backend URL
- `EXPO_PUBLIC_APP_SCHEME=pryvapp` (or not present, which is fine)

### Test 2: App Configuration

```bash
# Check URL scheme in app.json
cat app.json | grep -A 1 '"scheme"'
```

**Expected Output:**
```json
"scheme": "pryvapp",
```

### Test 3: Build and Run

```bash
# Clear cache and restart
npx expo start --clear
```

**Expected:**
- App starts without errors
- No warnings about URL schemes

### Test 4: Payment Success Flow

**Steps:**
1. Open app and connect wallet
2. Navigate to subscription screen
3. Tap "Upgrade to Basic" or "Upgrade to Pro"
4. In Stripe checkout, use test card: `4242 4242 4242 4242`
5. Complete payment

**Expected Behavior:**
- ✅ Stripe checkout opens in in-app browser
- ✅ After payment, app automatically comes to foreground
- ✅ Alert shows: "Payment Successful!"
- ✅ You're on the subscription screen
- ✅ Subscription status shows "Active" after ~2 seconds

**Console Logs to Look For:**
```
🔗 [LAYOUT] Deep link received: pryvapp://payment/success?session_id=cs_...
✅ [LAYOUT] Payment successful, session: cs_...
🔄 [SUBSCRIPTION] Refreshing status after checkout
```

### Test 5: Payment Cancel Flow

**Steps:**
1. Navigate to subscription screen
2. Tap "Upgrade to Basic"
3. In Stripe checkout, tap Back/Close button

**Expected Behavior:**
- ✅ App automatically comes to foreground
- ✅ Alert shows: "Payment Cancelled"
- ✅ You're on the subscription screen
- ✅ Subscription status unchanged

**Console Logs to Look For:**
```
🔗 [LAYOUT] Deep link received: pryvapp://payment/cancel
⚠️ [LAYOUT] Payment cancelled
```

### Test 6: Manual Deep Link Test

**iOS Simulator:**
```bash
xcrun simctl openurl booted "pryvapp://payment/success?session_id=test_123"
```

**Android Emulator:**
```bash
adb shell am start -W -a android.intent.action.VIEW -d "pryvapp://payment/success?session_id=test_123"
```

**Expected Behavior:**
- ✅ App opens (if not already open)
- ✅ Alert shows: "Payment Successful!"
- ✅ Navigates to subscription screen

### Test 7: Backend Integration

**Steps:**
1. Open the network inspector in your browser or Charles Proxy
2. Tap "Upgrade to Basic"
3. Check the request to `/api/mobile/subscribe-simple`

**Expected Request Body:**
```json
{
  "walletAddress": "0x...",
  "tier": "basic",
  "successRedirect": "pryvapp://payment/success?session_id={CHECKOUT_SESSION_ID}",
  "cancelRedirect": "pryvapp://payment/cancel"
}
```

**Expected Response:**
```json
{
  "sessionId": "cs_test_...",
  "url": "https://checkout.stripe.com/pay/cs_test_..."
}
```

## 🐛 Common Issues and Solutions

### Issue 1: Deep Link Doesn't Open App

**Symptoms:**
- After payment, browser shows "Cannot open page"
- App doesn't come to foreground

**Solution:**
```bash
# Rebuild the app (required after changing app.json)
npx expo prebuild --clean
npx expo run:ios
# or
npx expo run:android
```

### Issue 2: Backend Rejects Redirect URLs

**Symptoms:**
- API returns error: "Invalid successRedirect URL"

**Solution:**
- Verify backend allows `pryvapp://` URLs
- Check backend allowed URL patterns
- Contact backend team to add `pryvapp://` to allowlist

### Issue 3: Alert Shows but Subscription Doesn't Update

**Symptoms:**
- Payment successful alert appears
- But subscription screen still shows "No subscription"

**Solutions:**
1. Wait 3-5 seconds (webhook processing delay)
2. Pull down to refresh subscription screen
3. Check backend webhook logs
4. Verify Stripe webhook is configured correctly

### Issue 4: Deep Link Handler Not Triggering

**Symptoms:**
- App opens but no alert shown
- Console shows no deep link logs

**Solution:**
1. Check console for any JavaScript errors
2. Verify `Linking.addEventListener` is registered
3. Restart app with `npx expo start --clear`

### Issue 5: Wrong URL Scheme

**Symptoms:**
- Console shows: `Cannot open URL: com.pryv.xyz://...`

**Solution:**
```bash
# 1. Update app.json
# Change: "scheme": "com.pryv.xyz"
# To: "scheme": "pryvapp"

# 2. Update .env (if present)
# Change: EXPO_PUBLIC_APP_SCHEME=com.pryv.xyz
# To: EXPO_PUBLIC_APP_SCHEME=pryvapp

# 3. Rebuild
npx expo prebuild --clean
npx expo run:ios
```

## 📋 Pre-Production Checklist

Before deploying to production, verify:

- [ ] Backend validates redirect URLs (security)
- [ ] Backend allows `pryvapp://` scheme
- [ ] Stripe webhooks are configured and tested
- [ ] Test successful payment flow on iOS
- [ ] Test successful payment flow on Android
- [ ] Test cancelled payment flow on iOS
- [ ] Test cancelled payment flow on Android
- [ ] Test app opens correctly from background
- [ ] Test app opens correctly when fully closed
- [ ] Console logs show appropriate messages
- [ ] Error handling works (network failures, etc.)
- [ ] Subscription status refreshes automatically
- [ ] Customer portal deep link works (`pryvapp://manage`)

## 📚 Quick Reference

### Files Modified

1. **app.json** - URL scheme configuration
2. **services/stripeService.ts** - API integration with redirects
3. **app/_layout.tsx** - Deep link handling
4. **docs/ENVIRONMENT_VARIABLES.md** - Documentation

### Deep Link Format

```
pryvapp://payment/success?session_id={CHECKOUT_SESSION_ID}
pryvapp://payment/cancel
pryvapp://chat
pryvapp://manage
```

### Environment Variables

```bash
# Required
EXPO_PUBLIC_TEE_ENCLAVE_URL=https://your-backend.com
EXPO_PUBLIC_THIRDWEB_CLIENT_ID=your_client_id

# Optional
EXPO_PUBLIC_APP_SCHEME=pryvapp
EXPO_PUBLIC_WAITLIST_ENABLED=false
```

### Useful Commands

```bash
# Clear cache and restart
npx expo start --clear

# Rebuild iOS
npx expo run:ios

# Rebuild Android
npx expo run:android

# Test deep link on iOS simulator
xcrun simctl openurl booted "pryvapp://payment/success?session_id=test"

# Test deep link on Android emulator
adb shell am start -W -a android.intent.action.VIEW -d "pryvapp://payment/success?session_id=test"

# View logs
npx expo start --dev-client
# Then press 'j' to open debugger
```

## ✅ Final Verification

Run through this quick checklist:

1. [ ] Environment variables are set in `.env`
2. [ ] `app.json` has `"scheme": "pryvapp"`
3. [ ] App builds and runs without errors
4. [ ] Can complete test payment successfully
5. [ ] Deep link opens app after payment
6. [ ] Alert shows payment status
7. [ ] Subscription screen updates automatically
8. [ ] Can cancel payment and return to app
9. [ ] Console logs show deep link activity
10. [ ] Both iOS and Android tested

## 🎉 Success Criteria

You'll know everything is working when:

1. ✅ User taps "Subscribe"
2. ✅ Stripe checkout opens in browser
3. ✅ User completes payment
4. ✅ App automatically comes to foreground
5. ✅ Alert says "Payment Successful!"
6. ✅ Subscription screen shows active subscription
7. ✅ User can access premium features

---

## Need Help?

- 📖 See [DEEP_LINKING_SETUP.md](./DEEP_LINKING_SETUP.md) for detailed documentation
- 🔧 See [MOBILE_STRIPE_CHECKOUT_GUIDE.md](./MOBILE_STRIPE_CHECKOUT_GUIDE.md) for Stripe setup
- 🌐 See [ENVIRONMENT_VARIABLES.md](./ENVIRONMENT_VARIABLES.md) for configuration
- 🐛 See [DEBUGGING_GUIDE.md](./DEBUGGING_GUIDE.md) for troubleshooting
