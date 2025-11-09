# Deep Linking Documentation Index

**Quick Navigation for Payment Deep Linking Implementation**

---

## 📚 Documentation Overview

### For Mobile/Frontend Developers

1. **[DEEP_LINKING_IMPLEMENTATION_GUIDE.md](./DEEP_LINKING_IMPLEMENTATION_GUIDE.md)** ⭐
   - **Complete implementation guide** covering both client and server
   - What was done on client side
   - What needs to be done on server side
   - Complete payment flow diagrams
   - Security considerations
   - Testing procedures
   - **Start here for full understanding**

2. **[DEEP_LINKING_SETUP.md](./DEEP_LINKING_SETUP.md)**
   - Detailed client-side implementation documentation
   - Configuration details
   - Supported deep link routes
   - Platform-specific notes (iOS/Android)
   - Troubleshooting guide
   - Advanced configuration options

3. **[DEEP_LINKING_CHECKLIST.md](./DEEP_LINKING_CHECKLIST.md)**
   - Step-by-step verification checklist
   - Testing procedures for each scenario
   - Common issues and solutions
   - Pre-production checklist
   - Quick reference commands

4. **[DEEP_LINKING_CHANGES_SUMMARY.md](./DEEP_LINKING_CHANGES_SUMMARY.md)**
   - Summary of all client-side changes made
   - Before/after comparison
   - Files modified
   - Migration guide

### For Backend Developers

1. **[BACKEND_DEEP_LINKING_TODO.md](./BACKEND_DEEP_LINKING_TODO.md)** ⭐
   - **Quick reference with copy/paste code**
   - Exactly what needs to be implemented
   - Complete code examples
   - Security requirements
   - Testing commands
   - **Start here for backend implementation**

2. **[DEEP_LINKING_IMPLEMENTATION_GUIDE.md](./DEEP_LINKING_IMPLEMENTATION_GUIDE.md)**
   - Section on server-side requirements
   - Complete endpoint examples
   - URL validation patterns
   - Deployment checklist

---

## 🎯 Quick Start

### I'm a Frontend Developer
1. Read: **[DEEP_LINKING_SETUP.md](./DEEP_LINKING_SETUP.md)**
2. Test: **[DEEP_LINKING_CHECKLIST.md](./DEEP_LINKING_CHECKLIST.md)**
3. Everything on the client is already done ✅

### I'm a Backend Developer
1. Read: **[BACKEND_DEEP_LINKING_TODO.md](./BACKEND_DEEP_LINKING_TODO.md)**
2. Copy the code examples
3. Test with the provided curl commands
4. Deploy!

### I Want the Full Picture
1. Read: **[DEEP_LINKING_IMPLEMENTATION_GUIDE.md](./DEEP_LINKING_IMPLEMENTATION_GUIDE.md)**
2. Complete overview of client + server implementation

---

## 📋 What's Been Done (Client Side)

✅ **URL Scheme Configuration**
- App registered for `pryvapp://` URLs
- File: `app.json`

✅ **API Integration**
- Sends `successRedirect` and `cancelRedirect` to backend
- File: `services/stripeService.ts`

✅ **Deep Link Handler**
- Catches payment redirects
- Shows status alerts
- Auto-navigates to subscription screen
- File: `app/_layout.tsx`

✅ **Documentation**
- Complete implementation guides
- Testing checklists
- Troubleshooting guides

---

## ⚠️ What Needs to Be Done (Server Side)

### Required Changes

1. **Accept redirect parameters** in subscribe endpoint
   - `successRedirect` (optional string)
   - `cancelRedirect` (optional string)

2. **Validate redirect URLs** (security!)
   - Use allowlist pattern matching
   - Only allow `pryvapp://`, `pryv://`, and your domains

3. **Pass redirects to Stripe**
   - Use in `stripe.checkout.sessions.create()`
   - Set `success_url` and `cancel_url`

4. **Update customer portal** (optional)
   - Accept `returnUrl` parameter
   - Use in `stripe.billingPortal.sessions.create()`

### Implementation Time
- **Estimated:** 1-2 hours
- **Priority:** Medium (improves UX, but existing flow still works)

---

## 🔄 Payment Flow

```
User Taps Subscribe
  ↓
App sends: { 
  walletAddress, 
  tier,
  successRedirect: "pryvapp://payment/success?session_id={CHECKOUT_SESSION_ID}",
  cancelRedirect: "pryvapp://payment/cancel"
}
  ↓
Backend validates URLs (security!)
  ↓
Backend creates Stripe session with custom redirects
  ↓
User completes payment in Stripe
  ↓
Stripe redirects to: pryvapp://payment/success
  ↓
App automatically opens
  ↓
Alert: "Payment Successful!"
  ↓
Navigate to subscription screen
  ↓
Auto-refresh shows active subscription
```

---

## 🧪 Testing

### Test Mobile App (Client)

```bash
# iOS Simulator
xcrun simctl openurl booted "pryvapp://payment/success?session_id=test_123"

# Android Emulator
adb shell am start -W -a android.intent.action.VIEW -d "pryvapp://payment/success?session_id=test_123"
```

### Test Backend API

```bash
# Test with custom redirects
curl -X POST http://localhost:3000/api/mobile/subscribe-simple \
  -H "Content-Type: application/json" \
  -d '{
    "walletAddress": "0x123...",
    "tier": "basic",
    "successRedirect": "pryvapp://payment/success?session_id={CHECKOUT_SESSION_ID}",
    "cancelRedirect": "pryvapp://payment/cancel"
  }'

# Should return: { "sessionId": "cs_...", "url": "https://checkout..." }
```

```bash
# Test security (should reject)
curl -X POST http://localhost:3000/api/mobile/subscribe-simple \
  -H "Content-Type: application/json" \
  -d '{
    "walletAddress": "0x123...",
    "tier": "basic",
    "successRedirect": "https://evil.com/redirect"
  }'

# Should return: { "error": "Invalid successRedirect URL" }
```

---

## 🔒 Security Checklist

Backend must:
- [ ] Validate all redirect URLs against allowlist
- [ ] Log rejected redirect attempts
- [ ] Use HTTPS in production
- [ ] Verify webhook signatures
- [ ] Rate limit API endpoints

---

## 📞 Support

### Documentation Files

| File | Purpose | Audience |
|------|---------|----------|
| `DEEP_LINKING_IMPLEMENTATION_GUIDE.md` | Complete guide (client + server) | Everyone |
| `BACKEND_DEEP_LINKING_TODO.md` | Quick backend implementation | Backend devs |
| `DEEP_LINKING_SETUP.md` | Client-side details | Frontend devs |
| `DEEP_LINKING_CHECKLIST.md` | Testing checklist | QA/Testing |
| `DEEP_LINKING_CHANGES_SUMMARY.md` | Change summary | Frontend devs |

### Related Documentation
- [Environment Variables](./ENVIRONMENT_VARIABLES.md)
- [Stripe Implementation](./STRIPE_IMPLEMENTATION_SUMMARY.md)
- [Mobile Stripe Checkout](./MOBILE_STRIPE_CHECKOUT_GUIDE.md)

---

## 🎯 Next Steps

### For Frontend Team
1. ✅ Everything is done on client side
2. Test the implementation using the checklist
3. Verify deep links work on iOS and Android

### For Backend Team
1. Read **[BACKEND_DEEP_LINKING_TODO.md](./BACKEND_DEEP_LINKING_TODO.md)**
2. Implement URL validation and redirect handling
3. Test with the provided curl commands
4. Deploy and verify with mobile app

### For QA Team
1. Use **[DEEP_LINKING_CHECKLIST.md](./DEEP_LINKING_CHECKLIST.md)**
2. Test payment success flow
3. Test payment cancel flow
4. Test on both iOS and Android
5. Verify security (invalid URLs should be rejected)

---

## Summary

### Client Side: ✅ COMPLETE

All code is implemented, tested, and documented.

### Server Side: ⚠️ TODO

Needs URL validation and redirect handling (1-2 hours work).

### Documentation: ✅ COMPLETE

Comprehensive guides for implementation, testing, and troubleshooting.

---

**Everything you need is in these docs. Happy coding! 🚀**

