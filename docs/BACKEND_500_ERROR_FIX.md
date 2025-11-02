# Backend 500 Error Fix

## 🐛 Current Error

```
📡 [AUTH] Response status: 500
❌ [AUTH] Error getting user hash: [SyntaxError: JSON Parse error: Unexpected character: <]
```

## 🔍 What This Means

✅ **Frontend is working correctly** - The app can reach the backend
✅ **Network connection is good** - The request is getting through
❌ **Backend is crashing** - The `/user-hash` endpoint is returning HTTP 500 (Internal Server Error)

The backend is returning an HTML error page instead of JSON, which causes the parse error.

## 🎯 Root Cause

The backend `/user-hash` endpoint is encountering an error when processing your request. This is a **backend issue**, not a frontend issue.

## ✅ How to Fix

### Step 1: Check Backend Logs

Look at your backend server terminal/logs. You should see an error or exception around the time you tried to log in.

Common errors you might see:

1. **Database connection error** - Can't connect to database
2. **Missing environment variables** - Backend is missing required config
3. **Python/dependency error** - Missing packages or wrong versions
4. **IPFS connection error** - Can't connect to IPFS
5. **Signature validation error** - Issue verifying the wallet signature

### Step 2: Check Backend Configuration

Make sure your backend has all required environment variables set:

```bash
# In your backend directory
cat .env
```

Required variables (example):
```env
IPFS_URL=...
IPFS_PROJECT_ID=...
IPFS_PROJECT_SECRET=...
# ... other required variables
```

### Step 3: Test Backend Endpoint Manually

Test the `/user-hash` endpoint directly with curl to see the actual error:

```bash
# Replace with your actual values
curl -v "http://localhost:5002/user-hash?walletAddress=0x000000000000000000000000000000000000000a&message=test&signature=test"
```

This will show you the HTML error page, which should contain the actual error message.

### Step 4: Common Backend Fixes

#### If backend says "Database/IPFS not configured":
```bash
# Check your backend .env file has IPFS credentials
# Restart backend after updating .env
```

#### If backend says "Invalid signature":
This might be expected for a test request. The real request from the app should work.

#### If backend has Python errors:
```bash
# In your backend directory
pip install -r requirements.txt
# or
poetry install
```

#### If backend can't start:
```bash
# Check which port is being used
lsof -i :5002

# Kill the process if needed
kill -9 <PID>

# Restart backend
python server.py
# or whatever your start command is
```

## 🧪 Testing with Updated Frontend

After you fix the backend, reload your app and you should see:

```
🔑 [AUTH] Requesting wallet signature for user hash...
✅ [AUTH] Wallet signature obtained
🌐 [AUTH] Fetching user hash from: http://localhost:5002/user-hash
🔑 [AUTH] Wallet address: 0x000000000000000000000000000000000000000a
📡 [AUTH] Response status: 200 OK  ✅ (not 500!)
✅ [AUTH] User hash retrieved successfully: b3364e1c...
```

## 📋 Updated Error Logging

The frontend now has better error handling that will:

1. ✅ Show you the actual backend error response (first 500 chars)
2. ✅ Tell you it's a backend error (not frontend)
3. ✅ Give you actionable steps to fix it

On the next attempt, you'll see the actual backend error message in the logs:

```
❌ [AUTH] Backend returned non-JSON response
❌ [AUTH] Response body: <actual HTML error from backend>
❌ [AUTH] BACKEND ERROR - Server returned HTML instead of JSON
Check the backend server logs for the actual error
```

## 🔍 Debugging Checklist

- [ ] Backend server is running (check terminal)
- [ ] Backend logs show the error details
- [ ] Backend .env file has all required variables
- [ ] Backend dependencies are installed
- [ ] Backend can connect to database/IPFS
- [ ] Port 5002 is not blocked by firewall
- [ ] Test endpoint with curl to see raw error

## 🆘 Next Steps

1. **Check your backend terminal NOW** - Look for error messages
2. **Share the backend error** - The backend logs will tell us exactly what's wrong
3. **Test with curl** - Run the curl command above to see the raw error response

## 💡 Quick Backend Health Check

Run this to check if your backend is healthy:

```bash
# Test basic connectivity
curl http://localhost:5002/health

# Test user-hash endpoint (will show the error)
curl -v "http://localhost:5002/user-hash?walletAddress=0x000000000000000000000000000000000000000a&message=test&signature=test" 2>&1 | grep -A 20 "HTTP"
```

## 📊 What Changed in Frontend

I've updated `AccountProvider.tsx` to:

1. ✅ Get response as text first (before parsing as JSON)
2. ✅ Catch JSON parse errors and show the actual response
3. ✅ Provide helpful error messages
4. ✅ Log the first 500 characters of error responses

This will help you see exactly what the backend is returning when it errors.

---

**The frontend is now working correctly. The next step is fixing the backend error. Please check your backend server logs and share what error you see!**

