# Network Error Fix - "Network request failed"

## 🐛 Error

```
ERROR  Failed to get user hash: [TypeError: Network request failed]
```

This error occurs when the frontend cannot reach the backend server to retrieve the hashed user ID.

## 🔍 Root Causes

The "Network request failed" error happens when:

1. ❌ Backend server is not running
2. ❌ Environment variable `EXPO_PUBLIC_TEE_ENCLAVE_URL` is not set or incorrect
3. ❌ The device/emulator cannot reach the backend URL
4. ❌ Backend server is not accepting requests (CORS, firewall, etc.)

## ✅ Step-by-Step Fix

### Step 1: Check if Backend Server is Running

**For local development:**
```bash
# Check if your backend server is running
# You should see logs indicating the server is active
```

The backend should be listening on a port (e.g., `http://localhost:8000` or similar).

### Step 2: Check Environment Configuration

**Check your `.env` file** in the project root:

```bash
# View your .env file
cat .env
```

You should see:
```env
EXPO_PUBLIC_TEE_ENCLAVE_URL=http://YOUR_BACKEND_URL
```

**Common configurations:**

| Environment | URL Example |
|------------|-------------|
| **Local iOS Simulator** | `http://localhost:8000` |
| **Local Android Emulator** | `http://10.0.2.2:8000` |
| **Local Physical Device** | `http://192.168.x.x:8000` (your computer's local IP) |
| **Remote Server** | `https://your-server.com` |

### Step 3: Set the Correct Backend URL

#### For iOS Simulator (localhost works):
```bash
echo "EXPO_PUBLIC_TEE_ENCLAVE_URL=http://localhost:8000" > .env
```

#### For Android Emulator (use 10.0.2.2):
```bash
echo "EXPO_PUBLIC_TEE_ENCLAVE_URL=http://10.0.2.2:8000" > .env
```

#### For Physical Device (use your computer's IP):

**First, find your computer's local IP:**

**macOS/Linux:**
```bash
# Get your local IP address
ifconfig | grep "inet " | grep -v 127.0.0.1
```

**Then create .env:**
```bash
# Replace 192.168.1.XXX with your actual IP
echo "EXPO_PUBLIC_TEE_ENCLAVE_URL=http://192.168.1.XXX:8000" > .env
```

### Step 4: Restart Your App

After changing `.env`, you MUST restart the Expo dev server:

```bash
# Stop the current server (Ctrl+C)
# Then restart
npm start
# or
yarn start
```

**IMPORTANT**: Just reloading the app is NOT enough - you must restart the Metro bundler!

### Step 5: Verify Backend is Reachable

Test if your backend is accessible:

```bash
# Replace with your backend URL
curl http://localhost:8000/health
# or
curl http://10.0.2.2:8000/health
```

You should get a response from the backend.

## 🔧 Platform-Specific Fixes

### iOS Simulator

iOS Simulator can use `localhost` directly:

```env
EXPO_PUBLIC_TEE_ENCLAVE_URL=http://localhost:8000
```

✅ Works with localhost
✅ No special configuration needed

### Android Emulator

Android Emulator needs `10.0.2.2` to reach the host machine:

```env
EXPO_PUBLIC_TEE_ENCLAVE_URL=http://10.0.2.2:8000
```

⚠️ `localhost` and `127.0.0.1` will NOT work on Android emulator
✅ Use `10.0.2.2` instead

### Physical Device (iOS or Android)

Physical devices need your computer's local network IP:

1. **Find your IP:**
   ```bash
   # macOS
   ipconfig getifaddr en0
   
   # Or use
   ifconfig | grep "inet " | grep -v 127.0.0.1
   ```

2. **Set in .env:**
   ```env
   EXPO_PUBLIC_TEE_ENCLAVE_URL=http://192.168.1.XXX:8000
   ```

3. **Ensure both devices are on same WiFi network**

4. **Check firewall allows incoming connections on port 8000**

## 🧪 Debugging Steps

### 1. Enable Better Logging

The updated `AccountProvider.tsx` now shows detailed logs. After the fix, you should see:

```
🔑 [AUTH] Requesting wallet signature for user hash...
✅ [AUTH] Wallet signature obtained
🌐 [AUTH] Fetching user hash from: http://localhost:8000/user-hash
🔑 [AUTH] Wallet address: 0x...
📡 [AUTH] Response status: 200 OK
✅ [AUTH] User hash retrieved successfully: b3364e1c...
```

### 2. Check Current URL Being Used

Look for this log line:
```
🌐 [AUTH] Fetching user hash from: [URL]
```

This will tell you exactly what URL the app is trying to reach.

### 3. Common Issues

| Log Message | Problem | Solution |
|------------|---------|----------|
| "TEE enclave URL not configured" | No `.env` file or missing variable | Create `.env` with `EXPO_PUBLIC_TEE_ENCLAVE_URL` |
| "Network request failed" | Can't reach backend | Check backend is running and URL is correct |
| "Response status: 404" | Backend running but endpoint not found | Check backend has `/user-hash` endpoint |
| "Response status: 500" | Backend error | Check backend logs |

## 📋 Checklist

Before the app will work, verify:

- [ ] Backend server is running (check backend logs/terminal)
- [ ] `.env` file exists in project root
- [ ] `EXPO_PUBLIC_TEE_ENCLAVE_URL` is set in `.env`
- [ ] URL matches your platform (localhost, 10.0.2.2, or local IP)
- [ ] Port number is correct (usually 8000)
- [ ] Expo dev server was restarted after changing `.env`
- [ ] Backend is reachable (test with curl or browser)
- [ ] Both devices on same WiFi (if using physical device)

## 🎯 Quick Test Commands

### Test Backend Availability

```bash
# Test health endpoint
curl http://localhost:8000/health

# Test user-hash endpoint (will fail without proper params, but should return 400 not network error)
curl "http://localhost:8000/user-hash?walletAddress=0x123&message=test&signature=test"
```

### Check Environment Variable Loaded

```bash
# Print your .env file
cat .env

# Verify it's set correctly
grep EXPO_PUBLIC_TEE_ENCLAVE_URL .env
```

### Restart Everything

```bash
# 1. Stop Expo (Ctrl+C in terminal)
# 2. Clear cache
npx expo start -c

# Or with npm/yarn
npm start -- -c
yarn start -c
```

## ✅ Success Indicators

When everything is working, you'll see:

```
🔑 [AUTH] Requesting wallet signature for user hash...
✅ [AUTH] Wallet signature obtained
🌐 [AUTH] Fetching user hash from: http://localhost:8000/user-hash
📡 [AUTH] Response status: 200 OK
✅ [AUTH] User hash retrieved successfully: b3364e1ca362ceb...
👤 [AUTH] Fetching user data with hashed ID: b3364e1ca362ceb...
✅ [AUTH] User data loaded: {...}
🔑 [CHAT HOOK] User ID (hashed): b3364e1ca362ceb...
```

## 🆘 Still Not Working?

If you're still getting network errors:

1. **Share your logs** - Look for the line starting with `🌐 [AUTH] Fetching user hash from:` and verify the URL
2. **Check backend logs** - See if the request is reaching the backend at all
3. **Test with curl** - If curl works but the app doesn't, it's likely a CORS issue
4. **Check firewall** - Ensure your firewall allows connections on the backend port
5. **Try a different network** - Some corporate/school networks block certain ports

---

**Need Help?**

Run these commands and share the output:

```bash
# 1. Show your backend URL
grep EXPO_PUBLIC_TEE_ENCLAVE_URL .env

# 2. Test if backend is reachable
curl -v http://YOUR_BACKEND_URL/health

# 3. Check if backend server is running
# (Share the terminal output from your backend server)
```

