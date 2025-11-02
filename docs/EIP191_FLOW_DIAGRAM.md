# EIP-191 Authentication Flow Diagram

## 🔄 Complete Flow Visualization

```
┌─────────────────────────────────────────────────────────────────────────┐
│                          MOBILE APP (Frontend)                          │
└─────────────────────────────────────────────────────────────────────────┘
                                    │
                                    │ 1. User connects wallet
                                    ▼
                    ┌───────────────────────────────┐
                    │   Generate Unique Message     │
                    │                               │
                    │  "Retrieve My User Hash.      │
                    │   UUID: abc-123-def-456"      │
                    └───────────────┬───────────────┘
                                    │
                                    │ 2. Plain message
                                    ▼
                    ┌───────────────────────────────┐
                    │   Thirdweb signMessage()      │
                    │                               │
                    │  Automatically adds prefix:   │
                    │  "\x19Ethereum Signed         │
                    │   Message:\n44{message}"      │
                    │                               │
                    │  Then signs with private key  │
                    └───────────────┬───────────────┘
                                    │
                                    │ 3. Signature (0x1234...abcd)
                                    ▼
                    ┌───────────────────────────────┐
                    │   Send to Backend             │
                    │                               │
                    │  GET /user-hash?              │
                    │   walletAddress=0x123...      │
                    │   message={original}          │
                    │   signature=0x1234...         │
                    └───────────────┬───────────────┘
                                    │
                                    │ HTTP GET
                                    ▼
┌─────────────────────────────────────────────────────────────────────────┐
│                          BACKEND (Node.js/viem)                         │
└─────────────────────────────────────────────────────────────────────────┘
                                    │
                                    │ 4. Receive parameters
                                    ▼
                    ┌───────────────────────────────┐
                    │   Extract Parameters          │
                    │                               │
                    │  • walletAddress (0x123...)   │
                    │  • message (original text)    │
                    │  • signature (0x1234...)      │
                    └───────────────┬───────────────┘
                                    │
                                    │ 5. Validate inputs
                                    ▼
                    ┌───────────────────────────────┐
                    │   Validate Message Format     │
                    │                               │
                    │  Regex check:                 │
                    │  "Retrieve My User Hash.      │
                    │   UUID: {valid-uuid}"         │
                    └───────────────┬───────────────┘
                                    │
                                    │ 6. Original message
                                    ▼
                    ┌───────────────────────────────┐
                    │   viem.verifyMessage()        │
                    │                               │
                    │  1. Adds same EIP-191 prefix  │
                    │  2. Hashes the prefixed msg   │
                    │  3. Recovers signer address   │
                    │  4. Compares with provided    │
                    └───────────────┬───────────────┘
                                    │
                    ┌───────────────┴───────────────┐
                    │                               │
                    ▼ true                          ▼ false
        ┌───────────────────┐           ┌──────────────────┐
        │  SIGNATURE VALID  │           │ SIGNATURE INVALID│
        └─────────┬─────────┘           └────────┬─────────┘
                  │                              │
                  │ 7. Generate hash             │ 8. Return error
                  ▼                              ▼
        ┌───────────────────┐           ┌──────────────────┐
        │ Hash wallet addr  │           │ HTTP 401         │
        │                   │           │ "Invalid sig"    │
        │ SHA256(address)   │           └──────────────────┘
        │ = userHash        │
        └─────────┬─────────┘
                  │
                  │ 9. Return success
                  ▼
        ┌───────────────────┐
        │ HTTP 200          │
        │ {                 │
        │   userHash: "..." │
        │ }                 │
        └─────────┬─────────┘
                  │
                  │ JSON response
                  ▼
┌─────────────────────────────────────────────────────────────────────────┐
│                          MOBILE APP (Frontend)                          │
└─────────────────────────────────────────────────────────────────────────┘
                                    │
                                    │ 10. Receive userHash
                                    ▼
                    ┌───────────────────────────────┐
                    │   Store User Hash             │
                    │                               │
                    │  setUserHash(data.userHash)   │
                    │                               │
                    │  User is now authenticated!   │
                    └───────────────────────────────┘
```

## 🔐 EIP-191 Technical Details

### What is EIP-191 Prefix?

```
Full Message = "\x19Ethereum Signed Message:\n" + length + original_message

Example:
  Original:  "Retrieve My User Hash. UUID: abc-123"
  Length:    44 characters
  Prefix:    "\x19Ethereum Signed Message:\n44"
  Full:      "\x19Ethereum Signed Message:\n44Retrieve My User Hash. UUID: abc-123"
  
  This full message is then:
  1. Hashed with Keccak256
  2. Signed with ECDSA (private key)
  3. Returns signature: { r, s, v }
```

### Byte Representation

```
Signature Format (65 bytes / 130 hex chars):

0x + [r: 32 bytes] + [s: 32 bytes] + [v: 1 byte]

Example:
0x 1234567890abcdef... (64 hex chars for r)
   fedcba0987654321... (64 hex chars for s)  
   1b                 (2 hex chars for v)

Total: 0x + 130 hex chars = 132 characters
```

## 🔒 Security Features

### 1. Prevents Transaction Replay
```
Without EIP-191:
  Message: "Send 100 ETH to 0x123"
  ❌ This could be submitted as a real transaction!

With EIP-191:
  Message: "\x19Ethereum Signed Message:\nSend 100 ETH to 0x123"
  ✅ Invalid transaction format - safe to sign
```

### 2. Prevents Message Replay
```
Message 1: "Retrieve My User Hash. UUID: abc-123"
Message 2: "Retrieve My User Hash. UUID: def-456"

Same wallet, different UUIDs = Different signatures
✅ Each authentication is unique
```

### 3. Cryptographic Proof
```
Signature proves:
1. Signer owns the private key of walletAddress
2. Signer approved this specific message
3. Message hasn't been tampered with

❌ Cannot fake without private key
✅ Mathematically verifiable
```

## 🎯 Key Takeaways

| Step | Who | Action | EIP-191 |
|------|-----|--------|---------|
| 1 | Frontend | Create message with UUID | Plain text |
| 2 | Thirdweb | Add prefix automatically | **✅ Adds** |
| 3 | Frontend | Sign and send to backend | Signature |
| 4 | Backend | Receive original message | Plain text |
| 5 | viem | Add prefix automatically | **✅ Adds** |
| 6 | Backend | Verify signature | Returns bool |

**Critical:** 
- ✅ Frontend sends **original** message (not prefixed)
- ✅ Backend receives **original** message (not prefixed)  
- ✅ Both libraries add prefix **automatically**
- ❌ Never manually add prefix yourself!

## 🧪 Example Values

### Frontend sends:
```
walletAddress: 0xB2B462dDe4EE1Ed8d64F5E7fB8b4e994A825331C
message: Retrieve My User Hash. UUID: 550e8400-e29b-41d4-a716-446655440000
signature: 0x1234567890abcdef1234567890abcdef1234567890abcdef1234567890abcdef1234567890abcdef1234567890abcdef1234567890abcdef1234567890abcdef1b
```

### Backend verifies:
```typescript
const isValid = await verifyMessage({
  address: "0xB2B462dDe4EE1Ed8d64F5E7fB8b4e994A825331C",
  message: "Retrieve My User Hash. UUID: 550e8400-e29b-41d4-a716-446655440000",
  signature: "0x1234...1b"
})
// Returns: true ✅
```

### Backend returns:
```json
{
  "userHash": "b3364e1ca362ceb687d1dbec96363e201bb73a12c73ce8becaad98264f61e2ac"
}
```

## 🐛 Debugging Guide

### Check 1: Message Length
```typescript
// Frontend log
console.log('Message:', message)
console.log('Length:', message.length)

// Backend log  
console.log('Received:', message)
console.log('Length:', message.length)

// Must match exactly!
```

### Check 2: Signature Format
```typescript
// Must be 132 characters (0x + 130 hex)
console.log('Signature length:', signature.length)
console.log('Valid format:', /^0x[a-fA-F0-9]{130}$/.test(signature))
```

### Check 3: Address Checksum
```typescript
// Both are valid (viem normalizes):
"0xb2b462dde4ee1ed8d64f5e7fb8b4e994a825331c"  // lowercase
"0xB2B462dDe4EE1Ed8d64F5E7fB8b4e994A825331C"  // checksummed

// viem accepts both formats
```

## 📚 Additional Resources

- [EIP-191 Specification](https://eips.ethereum.org/EIPS/eip-191)
- [viem Documentation](https://viem.sh/docs/utilities/verifyMessage.html)
- [ECDSA Signature Explained](https://en.wikipedia.org/wiki/Elliptic_Curve_Digital_Signature_Algorithm)
- [Ethereum Yellow Paper](https://ethereum.github.io/yellowpaper/paper.pdf)

---

**Status:** ✅ Your implementation is EIP-191 compliant!

Both Thirdweb (frontend) and viem (backend) handle the EIP-191 prefix automatically.

