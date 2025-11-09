# Password Gate Session Behavior

## Overview

The password gate now implements **session-based authentication**, requiring users to enter the password on each new sign-in while maintaining access during their current session.

## Behavior Changes

### ❌ OLD BEHAVIOR (Before)

```
User logs in → Enters password once → Access granted FOREVER
- Password stored globally (not tied to wallet)
- Password verification persisted indefinitely
- Never required again (even after logout/login)
- Same for all wallet addresses
```

### ✅ NEW BEHAVIOR (Current)

```
User logs in → Enters password → Access granted for SESSION
User logs out → Password verification cleared
User logs in again → Password required again
- Password verification tied to specific wallet address
- Automatically cleared on logout
- Required on every new sign-in
- Different wallets need separate password entry
```

## How It Works

### 1. **On Login**
```typescript
// User authenticates with wallet
account = { address: "0x123...abc" }

// Check if password was entered for THIS wallet address
storageKey = "pryv_password_verified_0x123...abc"
verified = AsyncStorage.getItem(storageKey)

if (verified === 'true') {
  // Already verified this session → Go to chat
} else {
  // Show password gate
}
```

### 2. **On Password Entry**
```typescript
// User enters correct password
AsyncStorage.setItem("pryv_password_verified_0x123...abc", "true")

// Access granted for this wallet address
router.push('/chat')
```

### 3. **On Logout**
```typescript
// User clicks "Sign Out"
disconnect(wallet)

// AccountProvider detects account became null
// Automatically clears ALL password verifications
AsyncStorage.getAllKeys().then(keys => {
  const passwordKeys = keys.filter(key => 
    key.startsWith('pryv_password_verified_')
  )
  AsyncStorage.multiRemove(passwordKeys)
})
```

### 4. **On Next Login**
```typescript
// User logs back in (same or different wallet)
// Password verification was cleared on logout
// Password gate is shown again
```

## User Experience Flow

### Scenario 1: Normal Use (Same Session)
```
1. User opens app
2. Logs in with Google/Email
3. Enters password ✓
4. Uses app normally
5. Closes app (doesn't log out)
6. Opens app again → Still logged in, NO password required
```

### Scenario 2: After Logout
```
1. User is logged in and verified
2. Goes to Settings → Sign Out
3. Logs back in (same wallet)
4. Password required again ✓
```

### Scenario 3: Different Wallet
```
1. User logs in with Wallet A → Enters password
2. Logs out
3. Logs in with Wallet B → Enters password again
   (Different wallet = separate password verification)
```

### Scenario 4: App Restart (While Logged In)
```
1. User verified with password
2. Force closes app
3. Reopens app
4. Wallet still connected → NO password required
   (Session still active)
```

## Implementation Details

### Storage Keys

```typescript
// OLD (Global, not tied to wallet)
'pryv_password_verified' → 'true'

// NEW (Per-wallet address)
'pryv_password_verified_0x1234567890abcdef...' → 'true'
'pryv_password_verified_0x9876543210fedcba...' → 'true'
```

### Code Changes

**1. Password Gate Screen (`app/beta-waitlist.tsx`)**
```typescript
// Check password verification for specific wallet
const storageKey = `${PASSWORD_STORAGE_PREFIX}${account.address}`;
const verified = await AsyncStorage.getItem(storageKey);
```

**2. Account Provider (`providers/AccountProvider.tsx`)**
```typescript
// Clear password verifications on logout
useEffect(() => {
  if (account?.address) {
    // User logged in - store wallet address
    AsyncStorage.setItem('walletAddress', account.address);
  } else {
    // User logged out - clear password verifications
    AsyncStorage.getAllKeys().then(keys => {
      const passwordKeys = keys.filter(key => 
        key.startsWith('pryv_password_verified_')
      );
      AsyncStorage.multiRemove(passwordKeys);
    });
  }
}, [account?.address]);
```

## Security Implications

### What This DOES Provide:
✅ Password required on each new sign-in
✅ Different wallets need separate password entry
✅ Automatic cleanup on logout
✅ No permanent password storage

### What This DOES NOT Provide:
❌ Protection against determined attackers
❌ Server-side validation (password still in client code)
❌ Rate limiting or brute force protection
❌ Backend tracking of who has access

### Why Password Is Still Not Fully Secure:
The password is stored in the app bundle:
```bash
# This is visible in the compiled JavaScript
EXPO_PUBLIC_APP_PASSWORD=pryv2024
```

Anyone can:
1. Inspect the app bundle
2. Find the password in the JavaScript
3. Bypass the password gate

**This is acceptable for:**
- Private beta access control
- Filtering casual users
- Temporary testing phases
- Combined with wallet authentication

**This is NOT acceptable for:**
- Protecting sensitive data
- Production security
- Financial applications
- Healthcare/privacy-critical apps

## Upgrading to Server-Side Validation

For **real security**, implement server-side validation:

```typescript
// Frontend sends password to backend
const response = await fetch('/verify-access', {
  method: 'POST',
  body: JSON.stringify({
    walletAddress: account.address,
    password: enteredPassword
  })
});

// Backend validates and returns JWT
const { token, expires } = await response.json();

// Store token (not password)
await AsyncStorage.setItem('access_token', token);
await AsyncStorage.setItem('token_expires', expires);
```

This way:
- Password never exposed in client code
- Backend tracks who has access
- Can revoke access anytime
- Rate limiting and brute force protection
- Real audit trail

## Testing

### Test Case 1: Password Required on New Login
1. Fresh install or cleared data
2. Log in with wallet
3. **EXPECT:** Password gate shown
4. Enter password
5. **EXPECT:** Access to chat

### Test Case 2: Password Remembered During Session
1. Already logged in and verified
2. Close app (don't log out)
3. Reopen app
4. **EXPECT:** Direct access to chat (no password)

### Test Case 3: Password Required After Logout
1. Logged in and verified
2. Go to Settings → Sign Out
3. Log back in (same wallet)
4. **EXPECT:** Password gate shown again

### Test Case 4: Different Wallet Needs New Password
1. Log in with Wallet A → Enter password
2. Log out
3. Log in with Wallet B
4. **EXPECT:** Password gate shown (different wallet)

### Test Case 5: Multiple Wallets Tracked Separately
1. Log in with Wallet A → Enter password → Access granted
2. Log out
3. Log in with Wallet B → Enter password → Access granted
4. Log out
5. Log in with Wallet A again
6. **EXPECT:** Password required (cleared on logout)

## Summary

The password gate now provides **session-based access control**:
- ✅ Password required on every new sign-in
- ✅ Automatic cleanup on logout
- ✅ Per-wallet verification
- ✅ Maintains access during active session

This balances **convenience** (don't re-enter password constantly) with **access control** (require password on new logins).

For production apps requiring **real security**, implement server-side validation with JWT tokens and backend tracking.

