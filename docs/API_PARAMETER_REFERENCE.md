# API Parameter Quick Reference

## 🚨 Critical Fix Applied

### The Issue That Was Causing 500 Errors

```diff
// providers/AccountProvider.tsx - Line 190

- const url = buildTeeEnclaveUrl(`/user?userId=${userHash}`);
+ const url = buildTeeEnclaveUrl(
+   `/user?userHash=${userHash}` +
+     `&walletAddress=${walletAddress}` +
+     `&message=${encodeURIComponent(authMessage)}` +
+     `&signature=${signature}`
+ );
```

**Why this matters:** The backend `/user` endpoint expects `userHash` but was receiving `userId`, causing validation to fail with a 500 error.

## API Endpoint Reference

### Authentication Endpoints

#### 1. Get User Hash (Sign In)
```typescript
// GET /user-hash?walletAddress={address}&message={message}&signature={signature}

const url = buildTeeEnclaveUrl(
  `/user-hash?walletAddress=${account.address}&message=${encodeURIComponent(message)}&signature=${signature}`
);
```

**Parameters:**
- `walletAddress`: Wallet address (e.g., `0x123...`)
- `message`: Original message that was signed
- `signature`: EIP-191 signature

**Returns:** `{ userHash: string }` - 64 character hex hash

---

#### 2. Get User Data
```typescript
// GET /user?userHash={hash}&walletAddress={address}&message={message}&signature={signature}

const url = buildTeeEnclaveUrl(
  `/user?userHash=${userHash}` +
    `&walletAddress=${walletAddress}` +
    `&message=${encodeURIComponent(authMessage)}` +
    `&signature=${signature}`
);
```

**Parameters:**
- `userHash`: 64-character hex hash (from `/user-hash` endpoint)
- `walletAddress`: Wallet address used to sign the message
- `message`: Signed auth message (`Pryv TEE | action=user_read | nonce=... | ts=...`)
- `signature`: Signature for the auth message

**Returns:** `{ user: User }` - User object with tier, credits, etc.

**⚠️ IMPORTANT:** Use `userHash`, NOT `userId`!

---

### Chat Endpoints

#### 3. Get Chat History
```typescript
// GET /chat-history?userId={hash}&walletAddress={address}&message={message}&signature={signature}

const url = buildTeeEnclaveUrl(
  `/chat-history?userId=${userHash}` +
    `&walletAddress=${walletAddress}` +
    `&message=${encodeURIComponent(authMessage)}` +
    `&signature=${signature}`
);
```

**Parameters:**
- `userId`: User hash (yes, it's called userId but the value is the user hash)
- `walletAddress`: Wallet address used to sign the message
- `message`: Signed auth message (`Pryv TEE | action=chat_history_read | nonce=... | ts=...`)
- `signature`: Signature for the auth message

**Returns:** `ChatSummary[]` - Array of chat summaries

---

#### 4. Get Specific Chat
```typescript
// GET /chat?userId={hash}&chatId={id}&walletAddress={address}&message={message}&signature={signature}

const url = buildTeeEnclaveUrl(
  `/chat?userId=${userHash}&chatId=${chatId}` +
    `&walletAddress=${walletAddress}` +
    `&message=${encodeURIComponent(authMessage)}` +
    `&signature=${signature}`
);
```

**Parameters:**
- `userId`: User hash
- `chatId`: Chat ID
- `walletAddress`: Wallet address used to sign the message
- `message`: Signed auth message (`Pryv TEE | action=chat_read | nonce=... | ts=...`)
- `signature`: Signature for the auth message

**Returns:** `{ messages: ChatMessage[], piiParameters: {} }`

---

#### 5. Send Prompt (Streaming)
```typescript
// POST /prompt

const response = await fetch(buildTeeEnclaveUrl('/prompt'), {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({
    walletAddress,       // Wallet used to sign the auth message
    authMessage,         // Pryv TEE | action=prompt | nonce=... | ts=...
    signature,           // Signature for authMessage
    userId: userHash,  // User hash in body
    chatId: chatId,
    message: message,
    modelId: 'gpt-5.1',
    // ... other options
  })
});
```

**Body Parameters:**
- `walletAddress`: Wallet address used to sign
- `authMessage`: Auth message for this request (`action=prompt`)
- `signature`: Signature for the auth message
- `userId`: User hash
- `chatId`: Chat ID
- `message`: Message object
- `modelId`: Model to use
- Other optional parameters

**Returns:** NDJSON stream

---

#### 6. Get Subscription Status
```typescript
// GET /subscription-status?userId={hash}&walletAddress={address}&message={message}&signature={signature}

const url = buildTeeEnclaveUrl(
  `/subscription-status?userId=${userHash}` +
    `&walletAddress=${walletAddress}` +
    `&message=${encodeURIComponent(authMessage)}` +
    `&signature=${signature}`
);
```

**Parameters:**
- `userId`: User hash
- `walletAddress`: Wallet address used to sign the message
- `message`: Signed auth message (`Pryv TEE | action=subscription_status_read | nonce=... | ts=...`)
- `signature`: Signature for the auth message

**Returns:** `{ tier, usdLeftInPeriod, promptsLeft, ... }`

---

## Parameter Naming Confusion Explained

The backend API uses **inconsistent parameter naming**, which caused this bug:

| Endpoint | Parameter Name | What It Actually Is |
|----------|----------------|---------------------|
| `/user-hash` | `walletAddress`, `message`, `signature` | Authentication credentials |
| `/user` | `userHash`, `walletAddress`, `message`, `signature` | User hash + signed auth message |
| `/chat-history` | `userId`, `walletAddress`, `message`, `signature` | User hash + signed auth message |
| `/chat` | `userId`, `chatId`, `walletAddress`, `message`, `signature` | User hash + chat ID + signed auth message |
| `/subscription-status` | `userId`, `walletAddress`, `message`, `signature` | User hash + signed auth message |
| `/prompt` (body) | `walletAddress`, `authMessage`, `signature`, `userId` | Signed auth message + user hash |

**The Key Distinction:**
- **`/user` endpoint:** Expects `userHash` parameter
- **All other endpoints:** Expect `userId` parameter
- **Both receive the same value:** The 64-character hex hash

## Valid User Hash Format

A valid user hash must be:
- Exactly **64 characters** long
- **Hexadecimal** only (0-9, a-f, A-F)
- Generated by backend from wallet signature

**Example:**
```
6aa06e790c2c3b009f5fcaf1dfc2abcab622be106161eabdfc9737a5b66bdb12
```

**Use the validation function:**
```typescript
import { isValidUserHash } from '@/utils/api';

if (!isValidUserHash(userHash)) {
  console.error('Invalid hash format!');
}
```

## Common Mistakes to Avoid

### ❌ Wrong Parameter Name
```typescript
// DON'T DO THIS
const url = buildTeeEnclaveUrl(`/user?userId=${userHash}`);
```

### ✅ Correct Parameter Name
```typescript
// DO THIS
const url = buildTeeEnclaveUrl(
  `/user?userHash=${userHash}` +
    `&walletAddress=${walletAddress}` +
    `&message=${encodeURIComponent(authMessage)}` +
    `&signature=${signature}`
);
```

---

### ❌ No URL Encoding
```typescript
// DON'T DO THIS
const url = `/user-hash?message=${message}`;  // Special chars will break!
```

### ✅ Proper URL Encoding
```typescript
// DO THIS
const url = `/user-hash?message=${encodeURIComponent(message)}`;
```

---

### ❌ No Validation
```typescript
// DON'T DO THIS
const url = buildTeeEnclaveUrl(
  `/user?userHash=${userHash}` +
    `&walletAddress=${walletAddress}` +
    `&message=${encodeURIComponent(authMessage)}` +
    `&signature=${signature}`
);
await fetch(url);  // Might send invalid hash!
```

### ✅ With Validation
```typescript
// DO THIS
if (!isValidUserHash(userHash)) {
  console.error('Invalid hash!');
  return;
}
const url = buildTeeEnclaveUrl(
  `/user?userHash=${userHash}` +
    `&walletAddress=${walletAddress}` +
    `&message=${encodeURIComponent(authMessage)}` +
    `&signature=${signature}`
);
await fetch(url);
```

## Debugging

### Check User Hash
```typescript
import { debugUserHash } from '@/utils/api';

debugUserHash(userHash);
```

Output:
```
🔍 [DEBUG] User Hash Analysis: {
  length: 64,
  expectedLength: 64,
  isValid: true,
  isHex: true,
  firstHalf: '6aa06e790c2c3b009f5fcaf1dfc2abca',
  secondHalf: 'b622be106161eabdfc9737a5b66bdb12',
  isDuplicated: false,
  sample: '6aa06e790c...5b66bdb12'
}
```

### Enable Request Logging

All API requests include comprehensive logging:

```typescript
// You'll see logs like:
🔑 [AUTH] Requesting wallet signature for user hash...
✅ [AUTH] Wallet signature obtained (EIP-191 format)
📦 [AUTH] Complete payload for /user-hash: { ... }
🌐 [AUTH] Full request URL: https://...
📡 [AUTH] Response status: 200 OK
✅ [AUTH] User hash retrieved successfully
🔍 [DEBUG] User Hash Analysis: { ... }
```

## Files That Use These Endpoints

| File | Endpoints Used | Status |
|------|----------------|--------|
| `providers/AccountProvider.tsx` | `/user-hash`, `/user` | ✅ Fixed |
| `hooks/useChat.ts` | `/prompt` | ✅ Correct |
| `hooks/useChatHistory.ts` | `/chat-history`, `/chat` | ✅ Correct |
| `hooks/useAppleIapSubscription.ts` | `/subscription-status` | ✅ Correct (wallet auth required) |

## Summary

The main bug was using `userId` instead of `userHash` for the `/user` endpoint. This is now fixed, and wallet auth fields are now required for `/user` and `/subscription-status`.

**Remember:** 
- `/user` uses `userHash` and requires wallet auth fields
- `/subscription-status` uses `userId` (user hash) and requires wallet auth fields
- Everything else uses `userId` (same 64-char hash) with its respective auth scheme

