# Backend Deep Linking TODO

**Quick Reference for Backend Developers**

## 🎯 What You Need to Implement

The mobile app is now sending custom redirect URLs for Stripe payments. You need to update the backend to accept and use these URLs.

---

## ✅ Task 1: Update Subscribe Endpoint

**Endpoint:** `POST /api/mobile/subscribe-simple`

### Current Request Body
```json
{
  "walletAddress": "0x817312E75736A5301e44BbD1A5d5377729890a18",
  "tier": "basic"
}
```

### New Request Body (from mobile app)
```json
{
  "walletAddress": "0x817312E75736A5301e44BbD1A5d5377729890a18",
  "tier": "basic",
  "successRedirect": "pryvapp://payment/success?session_id={CHECKOUT_SESSION_ID}",
  "cancelRedirect": "pryvapp://payment/cancel"
}
```

### Required Changes

**1. Accept new parameters:**
```typescript
interface SubscribeRequest {
  walletAddress: string;
  tier: 'basic' | 'pro';
  priceId?: string;
  successRedirect?: string;  // ← NEW
  cancelRedirect?: string;   // ← NEW
}
```

**2. Validate redirect URLs (SECURITY!):**
```typescript
const ALLOWED_REDIRECT_PATTERNS = [
  /^pryvapp:\/\//,           // Custom app scheme
  /^pryv:\/\//,              // Alternative scheme
  /^https:\/\/pryv\.xyz/,    // Production web
  /^https:\/\/app\.pryv\.xyz/, // App web
  /^http:\/\/localhost/,      // Dev only
  /^http:\/\/127\.0\.0\.1/,  // Dev only
];

function isValidRedirectUrl(url: string): boolean {
  if (!url) return false;
  return ALLOWED_REDIRECT_PATTERNS.some(pattern => pattern.test(url));
}

// In your endpoint:
if (successRedirect && !isValidRedirectUrl(successRedirect)) {
  return res.status(400).json({ error: 'Invalid successRedirect URL' });
}

if (cancelRedirect && !isValidRedirectUrl(cancelRedirect)) {
  return res.status(400).json({ error: 'Invalid cancelRedirect URL' });
}
```

**3. Use redirects in Stripe session:**
```typescript
// Set defaults for backward compatibility
const defaultSuccessUrl = `${process.env.SERVER_URL}/success?session_id={CHECKOUT_SESSION_ID}`;
const defaultCancelUrl = `https://pryv.xyz/chat?payment=cancelled`;

const session = await stripe.checkout.sessions.create({
  mode: 'subscription',
  customer: customerId,
  line_items: [{ price: priceId, quantity: 1 }],
  success_url: successRedirect || defaultSuccessUrl,  // ← Use custom URL
  cancel_url: cancelRedirect || defaultCancelUrl,     // ← Use custom URL
  // ... other params
});
```

---

## ✅ Task 2: Update Customer Portal Endpoint

**Endpoint:** `POST /stripe/create-portal-session`

### Request Body
```json
{
  "userId": "abc123...",
  "returnUrl": "pryvapp://manage"
}
```

### Required Changes

```typescript
app.post('/stripe/create-portal-session', async (req, res) => {
  const { userId, returnUrl } = req.body;

  // Validate return URL
  if (returnUrl && !isValidRedirectUrl(returnUrl)) {
    return res.status(400).json({ error: 'Invalid returnUrl' });
  }

  const session = await stripe.billingPortal.sessions.create({
    customer: customerId,
    return_url: returnUrl || 'https://pryv.xyz/manage',  // ← Use custom URL
  });

  res.json({ url: session.url });
});
```

---

## 🔒 Security Requirements

### ⚠️ CRITICAL: URL Validation

**DO:**
- ✅ Use strict allowlist pattern matching
- ✅ Validate against regex patterns
- ✅ Log rejected redirect attempts
- ✅ Return 400 error for invalid URLs

**DON'T:**
- ❌ Allow arbitrary URLs
- ❌ Use simple string matching (`startsWith`)
- ❌ Skip validation
- ❌ Silently ignore invalid URLs

### Example Security Issue

```javascript
// ❌ VULNERABLE - Don't do this!
if (successRedirect.startsWith('http')) {
  // Allows https://evil.com/steal-session
}

// ✅ SECURE - Do this instead!
const ALLOWED_PATTERNS = [/^pryvapp:\/\//, /^https:\/\/pryv\.xyz/];
if (!ALLOWED_PATTERNS.some(p => p.test(successRedirect))) {
  throw new Error('Invalid URL');
}
```

---

## 📝 Complete Code Example

```typescript
import Stripe from 'stripe';
import { Request, Response } from 'express';

const stripe = new Stripe(process.env.STRIPE_SECRET_KEY!);

// URL validation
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

// Subscribe endpoint
app.post('/api/mobile/subscribe-simple', async (req: Request, res: Response) => {
  try {
    const {
      walletAddress,
      tier,
      priceId,
      successRedirect,
      cancelRedirect,
    } = req.body;

    // Validate required fields
    if (!walletAddress) {
      return res.status(400).json({ error: 'walletAddress is required' });
    }

    if (!tier && !priceId) {
      return res.status(400).json({ error: 'Either tier or priceId is required' });
    }

    // Validate redirect URLs (SECURITY!)
    if (successRedirect && !isValidRedirectUrl(successRedirect)) {
      console.error('⚠️ Invalid successRedirect:', successRedirect);
      return res.status(400).json({ error: 'Invalid successRedirect URL' });
    }

    if (cancelRedirect && !isValidRedirectUrl(cancelRedirect)) {
      console.error('⚠️ Invalid cancelRedirect:', cancelRedirect);
      return res.status(400).json({ error: 'Invalid cancelRedirect URL' });
    }

    // Get or create customer
    const customer = await findOrCreateCustomer(walletAddress);

    // Get price ID
    const finalPriceId = priceId || getPriceIdFromTier(tier);

    // Set defaults (backward compatibility)
    const defaultSuccessUrl = `${process.env.SERVER_URL}/success?session_id={CHECKOUT_SESSION_ID}`;
    const defaultCancelUrl = `https://pryv.xyz/chat?payment=cancelled`;

    // Create Stripe checkout session
    const session = await stripe.checkout.sessions.create({
      mode: 'subscription',
      customer: customer.id,
      line_items: [{ price: finalPriceId, quantity: 1 }],
      success_url: successRedirect || defaultSuccessUrl,
      cancel_url: cancelRedirect || defaultCancelUrl,
      metadata: {
        walletAddress: walletAddress.toLowerCase(),
        tier: tier || 'unknown',
      },
      allow_promotion_codes: true,
      billing_address_collection: 'auto',
    });

    console.log('✅ Checkout session created:', {
      sessionId: session.id,
      tier,
      hasCustomRedirects: !!(successRedirect || cancelRedirect),
    });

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
  // Your existing customer logic here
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

---

## 🧪 Testing Your Implementation

### Test 1: With Custom Redirects (Mobile App)

```bash
curl -X POST http://localhost:3000/api/mobile/subscribe-simple \
  -H "Content-Type: application/json" \
  -d '{
    "walletAddress": "0x1234567890123456789012345678901234567890",
    "tier": "basic",
    "successRedirect": "pryvapp://payment/success?session_id={CHECKOUT_SESSION_ID}",
    "cancelRedirect": "pryvapp://payment/cancel"
  }'
```

**Expected Response:**
```json
{
  "sessionId": "cs_test_...",
  "url": "https://checkout.stripe.com/pay/cs_test_..."
}
```

**Verify Stripe Session:**
```bash
stripe sessions retrieve cs_test_xxx
```

Should show:
- `success_url`: `pryvapp://payment/success?session_id={CHECKOUT_SESSION_ID}`
- `cancel_url`: `pryvapp://payment/cancel`

### Test 2: Without Redirects (Backward Compatibility)

```bash
curl -X POST http://localhost:3000/api/mobile/subscribe-simple \
  -H "Content-Type: application/json" \
  -d '{
    "walletAddress": "0x1234567890123456789012345678901234567890",
    "tier": "basic"
  }'
```

**Expected:** Should work and use default web URLs

### Test 3: Invalid Redirect URL (Security)

```bash
curl -X POST http://localhost:3000/api/mobile/subscribe-simple \
  -H "Content-Type: application/json" \
  -d '{
    "walletAddress": "0x1234567890123456789012345678901234567890",
    "tier": "basic",
    "successRedirect": "https://evil.com/redirect",
    "cancelRedirect": "pryvapp://payment/cancel"
  }'
```

**Expected Response:**
```json
{
  "error": "Invalid successRedirect URL"
}
```

**Status Code:** 400

---

## 📋 Pre-Deployment Checklist

- [ ] Added URL validation function
- [ ] Updated subscribe endpoint to accept redirects
- [ ] Updated customer portal endpoint
- [ ] Validated URLs against allowlist
- [ ] Tested with valid `pryvapp://` URLs
- [ ] Tested with invalid URLs (should reject)
- [ ] Tested backward compatibility (no redirects)
- [ ] Added logging for redirect URLs
- [ ] Verified Stripe sessions use custom URLs
- [ ] Set up monitoring for invalid URL attempts
- [ ] Tested with mobile app end-to-end
- [ ] Deployed to staging/production

---

## 🐛 Common Issues

### Issue: "Invalid successRedirect URL"

**Cause:** Missing pattern in allowlist

**Fix:**
```typescript
const ALLOWED_REDIRECT_PATTERNS = [
  /^pryvapp:\/\//,  // ← Make sure this exists!
  // ...
];
```

### Issue: Redirects not working

**Cause:** Not passing to Stripe

**Fix:**
```typescript
const session = await stripe.checkout.sessions.create({
  success_url: successRedirect,  // ← Make sure these are set!
  cancel_url: cancelRedirect,
});

// Debug:
console.log('URLs:', { 
  success: session.success_url, 
  cancel: session.cancel_url 
});
```

### Issue: App doesn't open after payment

**Cause:** Stripe session has wrong URLs

**Fix:**
```bash
# Check the session in Stripe dashboard
stripe sessions retrieve cs_test_xxx

# Verify success_url starts with "pryvapp://"
```

---

## 🚀 Deployment Steps

1. **Update code** with URL validation and redirect handling
2. **Test locally** with curl/Postman
3. **Test with mobile app** (development build)
4. **Deploy to staging**
5. **Test on staging** with mobile app
6. **Monitor logs** for errors
7. **Deploy to production**
8. **Verify webhooks** are processing correctly
9. **Monitor** for security issues

---

## 📞 Need Help?

**Documentation:**
- [Full Implementation Guide](./DEEP_LINKING_IMPLEMENTATION_GUIDE.md)
- [Client-Side Setup](./DEEP_LINKING_SETUP.md)
- [Testing Checklist](./DEEP_LINKING_CHECKLIST.md)

**Quick Questions:**

**Q: What URLs should I allow?**
A: Only `pryvapp://`, `pryv://`, and your production domains (`https://pryv.xyz`, etc.)

**Q: Are these parameters required?**
A: No - they're optional for backward compatibility. If not provided, use default web URLs.

**Q: What if validation fails?**
A: Return 400 error with message "Invalid successRedirect URL" or "Invalid cancelRedirect URL"

**Q: Do I need to change webhooks?**
A: No - webhooks work the same way. The user just sees the app instead of a web page.

---

## Summary

### What the Mobile App Sends

```json
{
  "walletAddress": "0x...",
  "tier": "basic",
  "successRedirect": "pryvapp://payment/success?session_id={CHECKOUT_SESSION_ID}",
  "cancelRedirect": "pryvapp://payment/cancel"
}
```

### What You Need to Do

1. ✅ Accept these parameters
2. ✅ Validate URLs (security!)
3. ✅ Pass to Stripe checkout session
4. ✅ Keep backward compatibility
5. ✅ Test thoroughly

### Implementation Time

**Estimated:** 1-2 hours including testing

**Priority:** Medium (improves UX, existing flow still works)

---

**That's it! Copy the code example above and you're 90% done.** 🚀

