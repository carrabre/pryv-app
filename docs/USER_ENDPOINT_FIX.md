# User Endpoint Error Fix

## 🐛 Error: JSON Parse error when fetching user

```
ERROR  ❌ [AUTH] Error fetching user: [SyntaxError: JSON Parse error: Unexpected character: <]
```

## 🔍 What This Means

The backend `/user` endpoint is returning **HTML instead of JSON**. This typically happens when:

1. **404 Error** - User not found in database
2. **500 Error** - Backend crashed/error
3. **Wrong URL** - Endpoint doesn't exist

## ✅ Fix Applied

I've updated `providers/AccountProvider.tsx` to:

1. ✅ Show the **actual HTTP status code** (404, 500, etc.)
2. ✅ Display the **first 500 characters** of the error response
3. ✅ Provide **specific error messages** for common issues
4. ✅ Continue gracefully (non-blocking)

## 📋 Enhanced Logging

You'll now see detailed logs like:

### Case 1: User Not Found (404)
```
👤 [AUTH] Fetching user data with hashed ID: b3364e1c...
🌐 [AUTH] Fetching from URL: http://localhost:5002/user?userHash=b3364e1c...&walletAddress=0x...&message=Pryv%20TEE%20%7C%20action%3Duser_read%20%7C%20nonce%3D...%20%7C%20ts%3D...&signature=0x...
📡 [AUTH] User endpoint response status: 404 Not Found
❌ [AUTH] User endpoint returned non-JSON response
❌ [AUTH] Status: 404
❌ [AUTH] Response body: <html>...
⚠️  [AUTH] User not found - this may be a new user
⚠️  [AUTH] Backend should create user on first login
```

### Case 2: Backend Error (500)
```
👤 [AUTH] Fetching user data with hashed ID: b3364e1c...
🌐 [AUTH] Fetching from URL: http://localhost:5002/user?userHash=b3364e1c...&walletAddress=0x...&message=Pryv%20TEE%20%7C%20action%3Duser_read%20%7C%20nonce%3D...%20%7C%20ts%3D...&signature=0x...
📡 [AUTH] User endpoint response status: 500 Internal Server Error
❌ [AUTH] User endpoint returned non-JSON response
❌ [AUTH] Status: 500
❌ [AUTH] Response body: <html>...
❌ [AUTH] BACKEND ERROR - Server returned error page
Check the backend server logs for details
```

### Case 3: Success (200)
```
👤 [AUTH] Fetching user data with hashed ID: b3364e1c...
🌐 [AUTH] Fetching from URL: http://localhost:5002/user?userHash=b3364e1c...&walletAddress=0x...&message=Pryv%20TEE%20%7C%20action%3Duser_read%20%7C%20nonce%3D...%20%7C%20ts%3D...&signature=0x...
📡 [AUTH] User endpoint response status: 200 OK
👤 [AUTH] User data response: { status: 200, hasUser: true, data: {...} }
✅ [AUTH] User data loaded: { id: '...', tier: 'free', ... }
```

## 🔧 Backend Implementation

Your backend `/user` endpoint should:

### Option 1: Return User (Success)
```typescript
app.get('/user', async (req, res) => {
  const { userHash, walletAddress, message, signature } = req.query;
  
  // Find user in database
  if (!userHash || !walletAddress || !message || !signature) {
    return res.status(401).json({ error: 'Missing wallet auth fields' });
  }

  const user = await db.findUserByHash(userHash);
  
  if (user) {
    return res.status(200).json({
      user: {
        id: userHash,
        walletAddress: user.walletAddress,
        tier: user.tier || 'free',
        usdLeftInPeriod: user.usdLeftInPeriod || 100,
        email: user.email,
        createdAt: user.createdAt
      }
    });
  }
  
  // User not found - return 404 with JSON
  return res.status(404).json({
    error: 'User not found',
    message: 'No user exists with this ID'
  });
});
```

### Option 2: Auto-Create User (Recommended)
```typescript
app.get('/user', async (req, res) => {
  const { userHash, walletAddress, message, signature } = req.query;
  
  if (!userHash) {
    return res.status(400).json({ error: 'Missing userHash parameter' });
  }
  if (!walletAddress || !message || !signature) {
    return res.status(401).json({ error: 'Missing wallet auth fields' });
  }
  
  // Find or create user
  let user = await db.findUserByHash(userHash);
  
  if (!user) {
    console.log('Creating new user for hash:', userHash);
    
    // Create new user with defaults
    user = await db.createUser({
      id: userHash,
      tier: 'free',
      usdLeftInPeriod: 100,
      createdAt: Date.now()
    });
  }
  
  return res.status(200).json({
    user: {
      id: user.id,
      walletAddress: user.walletAddress,
      tier: user.tier,
      usdLeftInPeriod: user.usdLeftInPeriod,
      email: user.email,
      createdAt: user.createdAt
    }
  });
});
```

### ⚠️ Important: Always Return JSON

Even for errors, return JSON (not HTML):

```typescript
// ❌ WRONG - Returns HTML error page
app.get('/user', async (req, res) => {
  throw new Error('Something went wrong');  // Express sends HTML
});

// ✅ CORRECT - Returns JSON error
app.get('/user', async (req, res) => {
  try {
    // ... your code
  } catch (error) {
    return res.status(500).json({
      error: 'Internal server error',
      message: error.message
    });
  }
});
```

## 🧪 Testing Your Backend

### Test 1: Check if endpoint exists
```bash
curl -v "http://localhost:5002/user?userHash=test123&walletAddress=0x123&message=Pryv%20TEE%20%7C%20action%3Duser_read%20%7C%20nonce%3Dabc%20%7C%20ts%3D2026-01-01T00%3A00%3A00.000Z&signature=0xsignature"
```

**Expected (Success):**
```json
{
  "user": {
    "id": "test123",
    "tier": "free",
    "usdLeftInPeriod": 100
  }
}
```

**Expected (Not Found - but still JSON):**
```json
{
  "error": "User not found"
}
```

### Test 2: Check with real userHash
```bash
# Get userHash from app logs, then:
curl "http://localhost:5002/user?userHash=b3364e1ca362ceb687d1dbec96363e201bb73a12c73ce8becaad98264f61e2ac&walletAddress=0x123&message=Pryv%20TEE%20%7C%20action%3Duser_read%20%7C%20nonce%3Dabc%20%7C%20ts%3D2026-01-01T00%3A00%3A00.000Z&signature=0xsignature"
```

## 🔍 Debugging Steps

### Step 1: Check Backend Logs
Look at your backend terminal when the error occurs. You should see:
- What route was hit
- Any errors or stack traces
- Database connection issues

### Step 2: Verify Endpoint Exists
```bash
# List all routes in your backend
# (depends on your framework)
```

### Step 3: Check URL
The app is calling:
```
GET /user?userHash={userHash}&walletAddress={address}&message={authMessage}&signature={signature}
```

Make sure:
- ✅ Endpoint is `/user` (not `/users` or `/api/user`)
- ✅ Parameter is `userHash` (not `id` or `userId`)
- ✅ Wallet auth fields are present (`walletAddress`, `message`, `signature`)
- ✅ Backend is listening on the correct port

### Step 4: Test with Mock Data
Update your backend to return mock data temporarily:

```typescript
app.get('/user', (req, res) => {
  console.log('User endpoint hit with userHash:', req.query.userHash);
  
  // Return mock data to test
  return res.status(200).json({
    user: {
      id: req.query.userHash,
      walletAddress: '0x0000000000000000000000000000000000000000',
      tier: 'free',
      usdLeftInPeriod: 100,
      createdAt: Date.now()
    }
  });
});
```

## 📊 Common Causes & Solutions

| Error | Cause | Solution |
|-------|-------|----------|
| `404 Not Found` | Route doesn't exist | Check backend routes, ensure `/user` endpoint exists |
| `500 Internal Server Error` | Backend crash | Check backend logs, fix the error |
| `User not found` | Database query failed | Check database connection, implement auto-create |
| `Network Error` | Backend not running | Start backend server |
| `CORS Error` | CORS not configured | Add CORS headers to backend |

## ✅ Checklist

Backend `/user` endpoint should:

- [ ] Exist at `GET /user`
- [ ] Accept `userHash` query parameter
- [ ] Require wallet auth fields (`walletAddress`, `message`, `signature`)
- [ ] Return JSON (not HTML) for all responses
- [ ] Return 200 with user object on success
- [ ] Return 404 with JSON error if user not found (or auto-create)
- [ ] Return 400 with JSON error if userHash missing
- [ ] Return 500 with JSON error if server error
- [ ] Log all requests for debugging
- [ ] Include proper error handling

## 🎯 Quick Fix

If you just want to get it working quickly, add this to your backend:

```typescript
app.get('/user', async (req, res) => {
  try {
    const { userHash, walletAddress, message, signature } = req.query;
    
    if (!userHash) {
      return res.status(400).json({ error: 'Missing userHash' });
    }
    if (!walletAddress || !message || !signature) {
      return res.status(401).json({ error: 'Missing wallet auth fields' });
    }
    
    console.log('[USER] Request for userHash:', userHash);
    
    // TODO: Replace with real database query
    const mockUser = {
      id: userHash,
      walletAddress: 'Unknown',
      tier: 'free',
      usdLeftInPeriod: 100,
      createdAt: Date.now()
    };
    
    return res.status(200).json({ user: mockUser });
    
  } catch (error) {
    console.error('[USER] Error:', error);
    return res.status(500).json({ 
      error: 'Internal server error',
      message: error.message 
    });
  }
});
```

## 📚 Related Documentation

- `docs/BACKEND_EIP191_TEMPLATE.ts` - Full backend template
- `docs/EIP191_AUTHENTICATION.md` - Authentication flow
- `BACKEND_500_ERROR_FIX.md` - General backend errors

---

**Next Steps:**
1. Check the enhanced logs to see the actual HTTP status
2. Look at backend server logs to see the error
3. Implement the `/user` endpoint as shown above
4. Test with curl to verify it returns JSON

