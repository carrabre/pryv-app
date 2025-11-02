# EIP-191 Wallet Authentication

This document explains the EIP-191 authentication flow between the mobile app and backend.

## 🔐 What is EIP-191?

EIP-191 is an Ethereum standard for signing arbitrary data that is NOT a transaction. It prevents signed messages from being used as valid transactions by prepending a specific prefix.

**EIP-191 Format:**
```
"\x19Ethereum Signed Message:\n" + len(message) + message
```

## 🔄 Authentication Flow

### 1. Frontend (Mobile App)

Located in: `providers/AccountProvider.tsx`

```typescript
// 1. Create unique message (prevents replay attacks)
const userHashMessage = `Retrieve My User Hash. UUID: ${generateUuid()}`;

// 2. Sign message using Thirdweb (automatically applies EIP-191)
const signature = await account.signMessage({ message: userHashMessage });

// 3. Send to backend
const url = `/user-hash?walletAddress=${account.address}&message=${encodeURIComponent(userHashMessage)}&signature=${signature}`;
```

**What Thirdweb does automatically:**
- Takes your plain message: `"Retrieve My User Hash. UUID: abc123..."`
- Applies EIP-191 prefix: `"\x19Ethereum Signed Message:\n" + "44" + "Retrieve My User Hash. UUID: abc123..."`
- Signs the prefixed message with the wallet's private key
- Returns the signature as a hex string (65 bytes: r, s, v)

### 2. Backend (Node.js with viem)

**Endpoint:** `GET /user-hash`

**Query Parameters:**
- `walletAddress` - The Ethereum address (checksummed or lowercase)
- `message` - The **original** message (URL encoded)
- `signature` - The signature hex string

**Implementation:**

```typescript
import { verifyMessage } from 'viem'
import type { Address, Hex } from 'viem'

// Example Express endpoint
app.get('/user-hash', async (req, res) => {
  try {
    const { walletAddress, message, signature } = req.query
    
    // Validate inputs
    if (!walletAddress || !message || !signature) {
      return res.status(400).json({ error: 'Missing required parameters' })
    }
    
    // Verify EIP-191 signature
    const isValid = await verifyMessage({
      address: walletAddress as Address,
      message: message as string,        // Original message (viem handles EIP-191 internally)
      signature: signature as Hex
    })
    
    if (!isValid) {
      return res.status(401).json({ error: 'Invalid signature' })
    }
    
    // Generate deterministic user hash from wallet address
    const userHash = generateUserHash(walletAddress)
    
    return res.json({ userHash })
    
  } catch (error) {
    console.error('Signature verification error:', error)
    return res.status(500).json({ error: 'Signature verification failed' })
  }
})
```

**What viem's `verifyMessage` does automatically:**
1. Takes the original message
2. Applies EIP-191 prefix (same as frontend)
3. Recovers the signer's address from the signature
4. Compares recovered address with provided address
5. Returns `true` if they match, `false` otherwise

## ✅ Verification Checklist

### Frontend ✓
- [x] Uses `account.signMessage()` from Thirdweb
- [x] Sends original message (not prefixed)
- [x] Includes UUID for uniqueness
- [x] URL encodes the message parameter
- [x] Documented EIP-191 compliance

### Backend (Your Implementation)
- [ ] Uses `verifyMessage` from viem
- [ ] Passes original message (not prefixed)
- [ ] Validates all required parameters
- [ ] Returns 401 for invalid signatures
- [ ] Returns 400 for missing parameters
- [ ] Logs verification failures for debugging

## 🔍 Testing

### Test Valid Signature

1. Run the mobile app and connect a wallet
2. Check logs for:
```
🔑 [AUTH] Message to sign: Retrieve My User Hash. UUID: ...
✅ [AUTH] Wallet signature obtained (EIP-191 format)
✅ [AUTH] Signature: 0x...
```

3. Backend should verify successfully and return:
```json
{
  "userHash": "b3364e1ca362ceb687d1dbec96363e201bb73a12c73ce8becaad98264f61e2ac"
}
```

### Test Invalid Signature

```bash
# Should return 401
curl "http://localhost:5002/user-hash?walletAddress=0x123...&message=test&signature=0xinvalid"
```

### Test with curl

```bash
# Replace with actual values from app logs
WALLET="0xYourWalletAddress"
MESSAGE="Retrieve My User Hash. UUID: abc123..."
SIGNATURE="0x..."

curl -v "http://localhost:5002/user-hash?walletAddress=${WALLET}&message=${MESSAGE}&signature=${SIGNATURE}"
```

## 🐛 Common Issues

### Issue 1: "Invalid signature" but wallet is correct

**Cause:** Message mismatch between frontend and backend

**Solution:** 
- Ensure backend uses the **exact** original message (URL decode if needed)
- Check for extra whitespace or encoding issues
- Log both messages on backend to compare

```typescript
console.log('Received message:', message)
console.log('Message length:', message.length)
console.log('Message bytes:', Buffer.from(message).toString('hex'))
```

### Issue 2: Signature sometimes valid, sometimes invalid

**Cause:** Not using UUID (replay attack)

**Solution:**
- Frontend already includes UUID ✓
- Backend should optionally cache recent UUIDs to prevent reuse

### Issue 3: Different results with ethers vs viem

**Cause:** Both libraries handle EIP-191, but API differs

**Solution:**
- Use viem's `verifyMessage` (recommended)
- Or use ethers' `verifyMessage` (also works)
- **Never** manually prepend EIP-191 prefix (libraries do this)

## 📚 References

- [EIP-191 Specification](https://eips.ethereum.org/EIPS/eip-191)
- [Viem verifyMessage docs](https://viem.sh/docs/utilities/verifyMessage.html)
- [Thirdweb signMessage docs](https://portal.thirdweb.com/references/typescript/v5/signMessage)

## 🔒 Security Best Practices

1. **Always verify signatures on backend** - Never trust client-provided data
2. **Use unique messages** - Include UUID/nonce to prevent replay attacks
3. **Validate message format** - Ensure message matches expected pattern
4. **Rate limit** - Prevent brute force signature attempts
5. **HTTPS only** - Never send signatures over unencrypted connections
6. **Don't log signatures** - Keep signatures out of logs (security risk)

## 💡 Example: Full Backend Implementation

```typescript
import express from 'express'
import { verifyMessage } from 'viem'
import type { Address, Hex } from 'viem'
import crypto from 'crypto'

const app = express()

// In-memory cache for used UUIDs (use Redis in production)
const usedUUIDs = new Set<string>()

app.get('/user-hash', async (req, res) => {
  try {
    // 1. Extract and validate parameters
    const { walletAddress, message, signature } = req.query
    
    if (!walletAddress || !message || !signature) {
      return res.status(400).json({ 
        error: 'Missing required parameters',
        required: ['walletAddress', 'message', 'signature']
      })
    }
    
    // 2. Validate message format
    const messageRegex = /^Retrieve My User Hash\. UUID: [0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
    if (!messageRegex.test(message as string)) {
      return res.status(400).json({ error: 'Invalid message format' })
    }
    
    // 3. Extract and check UUID (prevent replay)
    const uuid = (message as string).split('UUID: ')[1]
    if (usedUUIDs.has(uuid)) {
      return res.status(401).json({ error: 'UUID already used (replay attack?)' })
    }
    
    // 4. Verify EIP-191 signature
    console.log('Verifying signature for:', walletAddress)
    const isValid = await verifyMessage({
      address: walletAddress as Address,
      message: message as string,
      signature: signature as Hex
    })
    
    if (!isValid) {
      console.warn('Invalid signature attempt:', { walletAddress, message: message.substring(0, 50) })
      return res.status(401).json({ error: 'Invalid signature' })
    }
    
    // 5. Mark UUID as used
    usedUUIDs.add(uuid)
    
    // 6. Generate deterministic user hash
    const userHash = crypto
      .createHash('sha256')
      .update(walletAddress.toLowerCase())
      .digest('hex')
    
    console.log('User authenticated:', { walletAddress, userHash })
    
    return res.json({ userHash })
    
  } catch (error) {
    console.error('Signature verification error:', error)
    return res.status(500).json({ error: 'Internal server error' })
  }
})

// Cleanup old UUIDs every hour
setInterval(() => {
  usedUUIDs.clear()
}, 60 * 60 * 1000)

app.listen(5002, () => {
  console.log('Server running on http://localhost:5002')
})
```

## 🎯 Summary

**Frontend (Mobile App):**
- ✅ Already EIP-191 compliant
- ✅ Uses Thirdweb's `signMessage()` 
- ✅ Sends original message + signature
- ✅ Includes UUID for security

**Backend (Your Responsibility):**
- ✅ Use viem's `verifyMessage()`
- ✅ Pass original message (not prefixed)
- ✅ Validate message format
- ✅ Check UUID uniqueness (optional but recommended)
- ✅ Return userHash on success

**Both sides handle EIP-191 automatically** - you just pass the original message! 🎉

