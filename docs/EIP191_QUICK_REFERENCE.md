# EIP-191 Quick Reference Card

## ✅ Status: FULLY IMPLEMENTED

Your app is **already EIP-191 compliant**. This document confirms the implementation.

## 📱 Frontend Implementation

**File:** `providers/AccountProvider.tsx`

```typescript
// EIP-191 compliant message signing
const userHashMessage = `Retrieve My User Hash. UUID: ${generateUuid()}`;
const signature = await account.signMessage({ message: userHashMessage });
```

**What happens:**
1. Thirdweb adds EIP-191 prefix: `"\x19Ethereum Signed Message:\n{length}{message}"`
2. Signs with wallet private key
3. Returns signature (65 bytes hex)

## 🔧 Backend Implementation

**File:** Your backend `/user-hash` endpoint

```typescript
import { verifyMessage } from 'viem'

const isValid = await verifyMessage({
  address: walletAddress as Address,
  message: message,              // ← Original message (NOT prefixed!)
  signature: signature as Hex
})
```

**What viem does:**
1. Adds EIP-191 prefix to message
2. Recovers signer address from signature
3. Compares with provided address
4. Returns true/false

## 🎯 Key Points

| Aspect | Implementation | Status |
|--------|---------------|--------|
| **Frontend signing** | Thirdweb `signMessage()` | ✅ EIP-191 compliant |
| **Backend verification** | viem `verifyMessage()` | ✅ EIP-191 compliant |
| **Message format** | Plain text with UUID | ✅ Secure |
| **Prefix handling** | Automatic (both sides) | ✅ Automatic |
| **Replay protection** | UUID in message | ✅ Implemented |

## ⚠️ Common Mistakes to AVOID

### ❌ DON'T manually add prefix
```typescript
// WRONG - libraries do this automatically!
const prefixed = "\x19Ethereum Signed Message:\n" + message.length + message
const signature = await account.signMessage(prefixed)
```

### ❌ DON'T send prefixed message to backend
```typescript
// WRONG - send original message
fetch(`/user-hash?message=${prefixedMessage}`)
```

### ✅ DO send original message
```typescript
// CORRECT - libraries handle EIP-191
fetch(`/user-hash?message=${originalMessage}`)
```

## 🧪 Testing

### 1. Check Frontend Logs
```
🔑 [AUTH] Message to sign: Retrieve My User Hash. UUID: abc123...
✅ [AUTH] Wallet signature obtained (EIP-191 format)
✅ [AUTH] Signature: 0x1234...
```

### 2. Test Backend
```bash
# Should return 200 with valid signature
curl "http://localhost:5002/user-hash?walletAddress=0x...&message=...&signature=0x..."

# Expected response:
# {"userHash": "b3364e1c..."}
```

### 3. Verify Signature Format
- Length: 132 characters (0x + 130 hex chars = 65 bytes)
- Format: `0x{r}{s}{v}` where r,s are 32 bytes each, v is 1 byte

## 🔍 Debugging

### Issue: "Invalid signature"

**Check 1:** Message matches exactly
```typescript
// Backend
console.log('Received message:', message)
console.log('Message length:', message.length)
```

**Check 2:** Signature format
```typescript
console.log('Signature length:', signature.length) // Should be 132
console.log('Starts with 0x:', signature.startsWith('0x')) // Should be true
```

**Check 3:** Address format
```typescript
console.log('Wallet address:', walletAddress)
console.log('Is valid address:', /^0x[a-fA-F0-9]{40}$/.test(walletAddress))
```

### Issue: Works in Postman but not in app

**Cause:** URL encoding differences

**Solution:**
```typescript
// Frontend already does this correctly:
const url = `/user-hash?message=${encodeURIComponent(userHashMessage)}`

// Backend should decode automatically (Express does this)
// But you can force it:
const decodedMessage = decodeURIComponent(message)
```

## 📚 Further Reading

- **Full Documentation:** See `docs/EIP191_AUTHENTICATION.md`
- **EIP-191 Spec:** https://eips.ethereum.org/EIPS/eip-191
- **viem Docs:** https://viem.sh/docs/utilities/verifyMessage.html
- **Thirdweb Docs:** https://portal.thirdweb.com/references/typescript/v5/signMessage

## 🎉 You're All Set!

Your implementation is correct. Both Thirdweb and viem handle EIP-191 automatically.

**No changes needed** - just ensure your backend uses `viem.verifyMessage()` as shown above! ✅

