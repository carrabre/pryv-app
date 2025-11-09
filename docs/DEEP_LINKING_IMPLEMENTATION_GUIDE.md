# Deep Linking Payment Implementation Guide

**Complete Guide: Client & Server Integration**

This document covers the complete deep linking implementation for mobile Stripe payments, including what has been implemented on the client side and what needs to be implemented on the server side.

---

## 📱 Client-Side Implementation (✅ COMPLETED)

### Overview

The mobile app has been fully configured to support deep linking for Stripe payment redirects. Users will be automatically redirected back to the app after completing or canceling a payment.

### Changes Made

#### 1. URL Scheme Configuration

**File:** `app.json`
```json
{
  "expo": {
    "scheme": "pryvapp"
  }
}
```

✅ **What this does:**
- Registers the app to handle `pryvapp://` URLs
- Allows the OS to open the app when Stripe redirects to custom URLs

#### 2. Stripe Service - Sends Redirect URLs

**File:** `services/stripeService.ts`

```typescript
// Default app scheme
const DEEP_LINK_SCHEME = process.env.EXPO_PUBLIC_APP_SCHEME || 'pryvapp';

// In createCheckoutSession function:
const body = {
  walletAddress: walletAddress.toLowerCase(),
  successRedirect: `${DEEP_LINK_SCHEME}://payment/success?session_id={CHECKOUT_SESSION_ID}`,
  cancelRedirect: `${DEEP_LINK_SCHEME}://payment/cancel`,
  tier: tier, // 'basic' or 'pro'
  // ... other params
};
```

✅ **What this does:**
- Sends custom redirect URLs to the backend API
- `{CHECKOUT_SESSION_ID}` placeholder will be replaced by Stripe
- Uses environment variable for flexibility

#### 3. Deep Link Handler

**File:** `app/_layout.tsx`

Handles incoming deep links and routes users appropriately:

| Deep Link | Action |
|-----------|--------|
| `pryvapp://payment/success` | Show success alert → Navigate to `/subscription` |
| `pryvapp://payment/cancel` | Show cancel alert → Navigate to `/subscription` |
| `pryvapp://chat` | Navigate to `/chat` |
| `pryvapp://manage` | Navigate to `/manage` |

✅ **What this does:**
- Listens for deep links when app is open or closed
- Shows user-friendly alerts for payment status
- Auto-navigates to appropriate screens
- Subscription screen auto-refreshes after payment

#### 4. Environment Variables

**File:** `.env` (optional)

```bash
EXPO_PUBLIC_APP_SCHEME=pryvapp
```

✅ **What this does:**
- Allows customization of the URL scheme
- Falls back to `pryvapp` if not set

---

## 🖥️ Server-Side Implementation (⚠️ REQUIRED)

### Overview

The backend needs to be updated to accept custom redirect URLs and configure Stripe checkout sessions accordingly. Below are the specific changes required.

### Required Changes

#### 1. Update API Endpoint to Accept Redirects

**Endpoint:** `POST /api/mobile/subscribe-simple`

**Current Request Body:**
```json
{
  "walletAddress": "0x817312E75736A5301e44BbD1A5d5377729890a18",
  "tier": "basic"
}
```

**New Request Body (with redirects):**
```json
{
  "walletAddress": "0x817312E75736A5301e44BbD1A5d5377729890a18",
  "tier": "basic",
  "successRedirect": "pryvapp://payment/success?session_id={CHECKOUT_SESSION_ID}",
  "cancelRedirect": "pryvapp://payment/cancel"
}
```

**New Fields:**
- `successRedirect` (string, optional): URL to redirect after successful payment
- `cancelRedirect` (string, optional): URL to redirect if payment is cancelled

#### 2. Validate Redirect URLs (Security)

**⚠️ CRITICAL:** You must validate redirect URLs to prevent open redirect vulnerabilities.

**Allowed URL Patterns:**
```javascript
const ALLOWED_REDIRECT_PATTERNS = [
  /^pryvapp:\/\//,           // Custom app scheme
  /^pryv:\/\//,              // Alternative custom scheme
  /^https:\/\/pryv\.xyz/,    // Production web
  /^https:\/\/app\.pryv\.xyz/, // App-specific web
  /^http:\/\/localhost/,      // Local development
  /^http:\/\/127\.0\.0\.1/,  // Local development
];

function isValidRedirectUrl(url) {
  if (!url) return false;
  return ALLOWED_REDIRECT_PATTERNS.some(pattern => pattern.test(url));
}
```

**Example Implementation (Node.js/Express):**

```javascript
app.post('/api/mobile/subscribe-simple', async (req, res) => {
  const { 
    walletAddress, 
    tier, 
    successRedirect, 
    cancelRedirect 
  } = req.body;

  // Validate redirect URLs
  if (successRedirect && !isValidRedirectUrl(successRedirect)) {
    return res.status(400).json({ 
      error: 'Invalid successRedirect URL' 
    });
  }

  if (cancelRedirect && !isValidRedirectUrl(cancelRedirect)) {
    return res.status(400).json({ 
      error: 'Invalid cancelRedirect URL' 
    });
  }

  // Continue with Stripe session creation...
});
```

#### 3. Use Redirects in Stripe Checkout Session

**Before:**
```javascript
const session = await stripe.checkout.sessions.create({
  mode: 'subscription',
  customer: customerId,
  line_items: [{ price: priceId, quantity: 1 }],
  success_url: `${process.env.SERVER_URL}/success?session_id={CHECKOUT_SESSION_ID}`,
  cancel_url: `https://pryv.xyz/chat?payment=cancelled`,
  // ... other params
});
```

**After (with custom redirects):**
```javascript
// Set default redirects if not provided (backward compatibility)
const defaultSuccessUrl = `${process.env.SERVER_URL}/success?session_id={CHECKOUT_SESSION_ID}`;
const defaultCancelUrl = `https://pryv.xyz/chat?payment=cancelled`;

const session = await stripe.checkout.sessions.create({
  mode: 'subscription',
  customer: customerId,
  line_items: [{ price: priceId, quantity: 1 }],
  success_url: successRedirect || defaultSuccessUrl,
  cancel_url: cancelRedirect || defaultCancelUrl,
  // ... other params
});
```

#### 4. Complete Example Implementation

**Full endpoint example (Node.js/TypeScript):**

```typescript
import Stripe from 'stripe';
import { Request, Response } from 'express';

const stripe = new Stripe(process.env.STRIPE_SECRET_KEY!);

const ALLOWED_REDIRECT_PATTERNS = [
  /^pryvapp:\/\//,
  /^pryv:\/\//,
  /^https:\/\/pryv\.xyz/,
  /^https:\/\/app\.pryv\.xyz/,
  /^http:\/\/localhost/,
  /^http:\/\/127\.0\.0\.1/,
];

function isValidRedirectUrl(url: string): boolean {
  if (!url) return false;
  return ALLOWED_REDIRECT_PATTERNS.some(pattern => pattern.test(url));
}

interface SubscribeRequest {
  walletAddress: string;
  tier: 'basic' | 'pro';
  priceId?: string;
  successRedirect?: string;
  cancelRedirect?: string;
}

app.post('/api/mobile/subscribe-simple', async (req: Request, res: Response) => {
  try {
    const {
      walletAddress,
      tier,
      priceId,
      successRedirect,
      cancelRedirect,
    }: SubscribeRequest = req.body;

    // Validate required fields
    if (!walletAddress) {
      return res.status(400).json({ error: 'walletAddress is required' });
    }

    if (!tier && !priceId) {
      return res.status(400).json({ error: 'Either tier or priceId is required' });
    }

    // Validate redirect URLs (security)
    if (successRedirect && !isValidRedirectUrl(successRedirect)) {
      console.error('Invalid successRedirect:', successRedirect);
      return res.status(400).json({ error: 'Invalid successRedirect URL' });
    }

    if (cancelRedirect && !isValidRedirectUrl(cancelRedirect)) {
      console.error('Invalid cancelRedirect:', cancelRedirect);
      return res.status(400).json({ error: 'Invalid cancelRedirect URL' });
    }

    // Get or create Stripe customer
    let customer = await findOrCreateCustomer(walletAddress);

    // Determine price ID from tier if not provided
    const finalPriceId = priceId || getPriceIdFromTier(tier);

    // Set default redirects (backward compatibility)
    const defaultSuccessUrl = `${process.env.SERVER_URL}/success?session_id={CHECKOUT_SESSION_ID}`;
    const defaultCancelUrl = `https://pryv.xyz/chat?payment=cancelled`;

    // Create Stripe checkout session
    const session = await stripe.checkout.sessions.create({
      mode: 'subscription',
      customer: customer.id,
      line_items: [
        {
          price: finalPriceId,
          quantity: 1,
        },
      ],
      success_url: successRedirect || defaultSuccessUrl,
      cancel_url: cancelRedirect || defaultCancelUrl,
      metadata: {
        walletAddress: walletAddress.toLowerCase(),
        tier: tier || 'unknown',
      },
      allow_promotion_codes: true,
      billing_address_collection: 'auto',
      automatic_tax: { enabled: true },
    });

    console.log('✅ Checkout session created:', {
      sessionId: session.id,
      customerId: customer.id,
      tier,
      successUrl: successRedirect || defaultSuccessUrl,
      cancelUrl: cancelRedirect || defaultCancelUrl,
    });

    // Return session details to client
    res.json({
      sessionId: session.id,
      url: session.url,
    });

  } catch (error) {
    console.error('❌ Error creating checkout session:', error);
    res.status(500).json({ 
      error: 'Failed to create checkout session',
      details: error.message 
    });
  }
});

// Helper functions
function getPriceIdFromTier(tier: 'basic' | 'pro'): string {
  const prices = {
    basic: process.env.STRIPE_BASIC_PRICE_ID,
    pro: process.env.STRIPE_PRO_PRICE_ID,
  };
  return prices[tier] || prices.basic;
}

async function findOrCreateCustomer(walletAddress: string) {
  // Your existing logic to find or create Stripe customer
  // This should query your database or Stripe API
  const customers = await stripe.customers.list({
    limit: 1,
    email: `${walletAddress}@wallet.local`,
  });

  if (customers.data.length > 0) {
    return customers.data[0];
  }

  return await stripe.customers.create({
    email: `${walletAddress}@wallet.local`,
    metadata: { walletAddress },
  });
}
```

#### 5. Update Customer Portal Endpoint (Optional)

The client also sends a `returnUrl` when opening the customer portal:

**Current Client Request:**
```typescript
// In app, when user taps "Manage Subscription"
const response = await fetch(`${API_BASE_URL}/stripe/create-portal-session`, {
  method: 'POST',
  body: JSON.stringify({
    userId: userId,
    returnUrl: `pryvapp://manage`,
  }),
});
```

**Server Implementation:**
```typescript
app.post('/stripe/create-portal-session', async (req: Request, res: Response) => {
  try {
    const { userId, returnUrl } = req.body;

    // Validate return URL
    if (returnUrl && !isValidRedirectUrl(returnUrl)) {
      return res.status(400).json({ error: 'Invalid returnUrl' });
    }

    // Get customer ID from userId
    const customer = await getCustomerByUserId(userId);

    const session = await stripe.billingPortal.sessions.create({
      customer: customer.stripeCustomerId,
      return_url: returnUrl || `https://pryv.xyz/manage`,
    });

    res.json({ url: session.url });
  } catch (error) {
    console.error('❌ Error creating portal session:', error);
    res.status(500).json({ error: 'Failed to create portal session' });
  }
});
```

---

## 🔄 Complete Payment Flow

### User Journey

```
┌─────────────────────────────────────────────────────────────┐
│ 1. User Opens App → Connects Wallet → Navigates to         │
│    Subscription Screen                                       │
└─────────────────────────────────────────────────────────────┘
                          ↓
┌─────────────────────────────────────────────────────────────┐
│ 2. User Taps "Subscribe to Basic" Button                    │
└─────────────────────────────────────────────────────────────┘
                          ↓
┌─────────────────────────────────────────────────────────────┐
│ 3. App Calls Backend API                                    │
│    POST /api/mobile/subscribe-simple                        │
│    {                                                         │
│      walletAddress: "0x...",                                │
│      tier: "basic",                                         │
│      successRedirect: "pryvapp://payment/success?...",      │
│      cancelRedirect: "pryvapp://payment/cancel"             │
│    }                                                         │
└─────────────────────────────────────────────────────────────┘
                          ↓
┌─────────────────────────────────────────────────────────────┐
│ 4. Backend Validates Redirects                              │
│    ✓ Check against allowlist                               │
│    ✓ Reject invalid URLs                                   │
└─────────────────────────────────────────────────────────────┘
                          ↓
┌─────────────────────────────────────────────────────────────┐
│ 5. Backend Creates Stripe Checkout Session                  │
│    stripe.checkout.sessions.create({                        │
│      success_url: "pryvapp://payment/success?...",          │
│      cancel_url: "pryvapp://payment/cancel"                 │
│    })                                                        │
└─────────────────────────────────────────────────────────────┘
                          ↓
┌─────────────────────────────────────────────────────────────┐
│ 6. Backend Returns Session URL                              │
│    { sessionId: "cs_...", url: "https://checkout..." }      │
└─────────────────────────────────────────────────────────────┘
                          ↓
┌─────────────────────────────────────────────────────────────┐
│ 7. App Opens Stripe Checkout in In-App Browser             │
└─────────────────────────────────────────────────────────────┘
                          ↓
┌─────────────────────────────────────────────────────────────┐
│ 8. User Enters Payment Info & Completes Payment             │
└─────────────────────────────────────────────────────────────┘
                          ↓
┌─────────────────────────────────────────────────────────────┐
│ 9. Stripe Redirects to Success URL                          │
│    pryvapp://payment/success?session_id=cs_test_123         │
└─────────────────────────────────────────────────────────────┘
                          ↓
┌─────────────────────────────────────────────────────────────┐
│ 10. Mobile OS Opens App with Deep Link                      │
└─────────────────────────────────────────────────────────────┘
                          ↓
┌─────────────────────────────────────────────────────────────┐
│ 11. App Deep Link Handler Catches Link                      │
│     - Shows "Payment Successful!" alert                     │
│     - Navigates to /subscription screen                     │
└─────────────────────────────────────────────────────────────┘
                          ↓
┌─────────────────────────────────────────────────────────────┐
│ 12. Stripe Webhook Fires (checkout.session.completed)       │
│     - Backend processes webhook                             │
│     - Updates user's subscription in database               │
└─────────────────────────────────────────────────────────────┘
                          ↓
┌─────────────────────────────────────────────────────────────┐
│ 13. App Auto-Refreshes Subscription Status (2s delay)       │
│     - Shows "Active Subscription" badge                     │
│     - Displays subscription details                         │
└─────────────────────────────────────────────────────────────┘
```

---

## 🧪 Testing

### Backend Testing

#### Test 1: Validate Redirect URL Security

```bash
# Test with valid URL
curl -X POST https://your-backend.com/api/mobile/subscribe-simple \
  -H "Content-Type: application/json" \
  -d '{
    "walletAddress": "0x123...",
    "tier": "basic",
    "successRedirect": "pryvapp://payment/success?session_id={CHECKOUT_SESSION_ID}",
    "cancelRedirect": "pryvapp://payment/cancel"
  }'

# Expected: 200 OK, returns sessionId and url
```

```bash
# Test with invalid URL (should be rejected)
curl -X POST https://your-backend.com/api/mobile/subscribe-simple \
  -H "Content-Type: application/json" \
  -d '{
    "walletAddress": "0x123...",
    "tier": "basic",
    "successRedirect": "https://evil.com/redirect",
    "cancelRedirect": "pryvapp://payment/cancel"
  }'

# Expected: 400 Bad Request, error: "Invalid successRedirect URL"
```

#### Test 2: Backward Compatibility

```bash
# Test without redirects (should use defaults)
curl -X POST https://your-backend.com/api/mobile/subscribe-simple \
  -H "Content-Type: application/json" \
  -d '{
    "walletAddress": "0x123...",
    "tier": "basic"
  }'

# Expected: 200 OK, uses default web URLs
```

#### Test 3: Verify Stripe Session

```bash
# After creating session, verify it includes custom URLs
stripe sessions retrieve cs_test_xxx

# Check output contains:
# - success_url: pryvapp://payment/success?session_id={CHECKOUT_SESSION_ID}
# - cancel_url: pryvapp://payment/cancel
```

### End-to-End Testing

1. **Test Payment Success:**
   - Open mobile app
   - Navigate to subscription screen
   - Tap "Subscribe to Basic"
   - Use test card: `4242 4242 4242 4242`
   - Complete payment
   - ✅ Verify app opens automatically
   - ✅ Verify success alert appears
   - ✅ Verify subscription screen shows active subscription

2. **Test Payment Cancel:**
   - Navigate to subscription screen
   - Tap "Subscribe to Basic"
   - Close Stripe checkout (tap back button)
   - ✅ Verify app opens automatically
   - ✅ Verify cancel alert appears
   - ✅ Verify no subscription is created

---

## 🔒 Security Checklist

### Backend Requirements

- [ ] **Validate all redirect URLs** against allowlist
- [ ] **Log rejected redirect attempts** for security monitoring
- [ ] **Use HTTPS in production** for all web URLs
- [ ] **Sanitize user inputs** (walletAddress, etc.)
- [ ] **Verify webhook signatures** from Stripe
- [ ] **Don't trust client data** - always verify with Stripe API
- [ ] **Rate limit API endpoints** to prevent abuse
- [ ] **Monitor for suspicious patterns** (same IP, rapid requests)

### URL Validation Pattern

```javascript
// ✅ DO: Strict allowlist
const ALLOWED_PATTERNS = [
  /^pryvapp:\/\//,
  /^https:\/\/pryv\.xyz/,
];

// ❌ DON'T: Open redirects
if (url.startsWith('http')) { /* DANGEROUS */ }
```

---

## 📋 Backend Deployment Checklist

### Before Deployment

- [ ] Add `pryvapp://` to URL allowlist
- [ ] Test redirect URL validation
- [ ] Verify Stripe API integration
- [ ] Test with Stripe test mode
- [ ] Set up webhook endpoints
- [ ] Configure webhook signing secrets
- [ ] Test backward compatibility (no redirects)
- [ ] Add logging for redirect URLs
- [ ] Set up error monitoring

### After Deployment

- [ ] Test with mobile app (iOS)
- [ ] Test with mobile app (Android)
- [ ] Verify webhooks are firing
- [ ] Monitor logs for errors
- [ ] Test customer portal redirects
- [ ] Verify subscription status API
- [ ] Test with real Stripe account (small amount)
- [ ] Monitor for security issues

---

## 🐛 Troubleshooting

### Backend Issues

**Issue: "Invalid successRedirect URL"**

**Cause:** URL validation rejecting valid URLs

**Solution:**
```javascript
// Ensure your allowlist includes pryvapp://
const ALLOWED_REDIRECT_PATTERNS = [
  /^pryvapp:\/\//,  // ← Make sure this is present
  // ... other patterns
];
```

**Issue: Redirects not working**

**Cause:** Stripe session not using custom URLs

**Solution:**
```javascript
// Verify you're passing redirects to Stripe:
const session = await stripe.checkout.sessions.create({
  success_url: successRedirect,  // ← Make sure these are set
  cancel_url: cancelRedirect,     // ← Make sure these are set
});

console.log('Session URLs:', {
  success: session.success_url,
  cancel: session.cancel_url,
});
```

**Issue: Webhooks not processing**

**Cause:** Webhook signature verification failing

**Solution:**
```javascript
// Verify webhook signature
const sig = request.headers['stripe-signature'];
const event = stripe.webhooks.constructEvent(
  request.body,
  sig,
  process.env.STRIPE_WEBHOOK_SECRET
);
```

---

## 📊 Monitoring & Analytics

### Recommended Logging

```javascript
// Log checkout session creation
console.log('📱 Mobile checkout session created:', {
  sessionId: session.id,
  walletAddress: walletAddress,
  tier: tier,
  successUrl: successRedirect || 'default',
  cancelUrl: cancelRedirect || 'default',
  timestamp: new Date().toISOString(),
});

// Log redirect URL validation
if (!isValidRedirectUrl(successRedirect)) {
  console.warn('⚠️ Invalid redirect URL attempted:', {
    url: successRedirect,
    walletAddress: walletAddress,
    ip: request.ip,
    timestamp: new Date().toISOString(),
  });
}
```

### Recommended Metrics

Track these metrics for monitoring:

- **Checkout sessions created** (with vs without custom redirects)
- **Invalid redirect attempts** (potential security issues)
- **Payment success rate** (mobile deep link vs web)
- **Payment cancellation rate**
- **Time to subscription activation** (payment → webhook → user sees status)

---

## 🔗 Related Documentation

- [Client-Side Deep Linking Setup](./DEEP_LINKING_SETUP.md)
- [Deep Linking Checklist](./DEEP_LINKING_CHECKLIST.md)
- [Environment Variables](./ENVIRONMENT_VARIABLES.md)
- [Stripe Integration](./STRIPE_IMPLEMENTATION_SUMMARY.md)

---

## Summary

### ✅ Client-Side (DONE)

1. URL scheme configured: `pryvapp://`
2. Sends `successRedirect` and `cancelRedirect` to API
3. Deep link handler catches payment redirects
4. Auto-navigates and shows status alerts
5. Subscription auto-refreshes after payment

### ⚠️ Server-Side (TODO)

1. **Accept redirect parameters** in `/api/mobile/subscribe-simple`
2. **Validate redirect URLs** against allowlist (security!)
3. **Pass redirects to Stripe** checkout session
4. **Handle customer portal** returnUrl
5. **Test thoroughly** before production
6. **Monitor and log** redirect activity

---

## Quick Start for Backend Developer

```javascript
// 1. Add URL validation
const ALLOWED_REDIRECT_PATTERNS = [
  /^pryvapp:\/\//,
  /^https:\/\/pryv\.xyz/,
];

function isValidRedirectUrl(url) {
  return url && ALLOWED_REDIRECT_PATTERNS.some(p => p.test(url));
}

// 2. Update your subscribe endpoint
app.post('/api/mobile/subscribe-simple', async (req, res) => {
  const { successRedirect, cancelRedirect, ...rest } = req.body;
  
  // Validate
  if (successRedirect && !isValidRedirectUrl(successRedirect)) {
    return res.status(400).json({ error: 'Invalid successRedirect URL' });
  }
  
  // Use in Stripe
  const session = await stripe.checkout.sessions.create({
    success_url: successRedirect || defaultUrl,
    cancel_url: cancelRedirect || defaultUrl,
    // ... rest
  });
  
  res.json({ sessionId: session.id, url: session.url });
});

// 3. Test with mobile app
// 4. Deploy
```

That's it! 🚀

