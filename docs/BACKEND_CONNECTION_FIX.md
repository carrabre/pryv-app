# Fixing "No Response Body" Error

## 🔍 The Problem

Your app is successfully reaching your backend at `http://127.0.0.1:5003/prompt` but getting "No response body".

This means:
- ✅ Request is being sent
- ✅ Backend is responding (status 200 OK)
- ❌ **But the response has no body**

## 🐛 Most Likely Causes

### 1. Backend Not Running Properly

The backend might be returning 200 OK but with an empty response.

**Check:**
```bash
# Test your backend directly
curl -X POST http://127.0.0.1:5003/prompt \
  -H "Content-Type: application/json" \
  -d '{
    "message": {"content": "test", "role": "user"},
    "modelId": "gpt-5.1",
    "userId": "test"
  }'
```

**Expected:** Should return NDJSON streaming data  
**If empty:** Backend issue - check your backend logs

### 2. Localhost Not Accessible from Simulator

iOS Simulator sometimes can't reach `127.0.0.1` properly.

**Fix:** Use your computer's actual IP address instead

**Find your IP:**
```bash
# macOS
ifconfig | grep "inet " | grep -v 127.0.0.1 | awk '{print $2}' | head -1

# Or check System Settings → Network
```

**Update your `.env`:**
```env
# Instead of:
EXPO_PUBLIC_TEE_ENCLAVE_URL=http://127.0.0.1:5003

# Use your actual IP:
EXPO_PUBLIC_TEE_ENCLAVE_URL=http://192.168.1.123:5003
```

Then restart the app!

### 3. Backend CORS Issues

Backend might be blocking requests from the app.

**Check your backend CORS settings:**
```javascript
// Express example
app.use(cors({
  origin: '*', // Or specific origin
  methods: ['GET', 'POST'],
}));
```

### 4. Backend Not Streaming

Backend might be returning a regular response instead of streaming.

**Backend must:**
- Set header: `Content-Type: application/x-ndjson`
- Stream responses line by line
- Each line must be valid JSON followed by `\n`

## 🔧 Quick Fixes to Try

### Fix 1: Use Your Computer's IP

1. **Find your IP:**
   ```bash
   ipconfig getifaddr en0
   ```

2. **Update `.env`:**
   ```env
   EXPO_PUBLIC_TEE_ENCLAVE_URL=http://YOUR_IP:5003
   ```
   Replace `YOUR_IP` with the actual IP (e.g., `192.168.1.123`)

3. **Restart app:**
   ```bash
   # Stop current app (Ctrl+C)
   npm start
   # Press 'i' for iOS
   ```

### Fix 2: Check Backend is Running

```bash
# Check if backend is accessible
nc -zv 127.0.0.1 5003

# If this fails, backend isn't running
# Start your backend!
```

### Fix 3: Test Backend Response

```bash
# Test what backend actually returns
curl -v -X POST http://127.0.0.1:5003/prompt \
  -H "Content-Type: application/json" \
  -d '{"message":{"content":"hi","role":"user"},"modelId":"gpt-5.1"}'
```

Look for:
- ✅ Response headers showing `Content-Type: application/x-ndjson`
- ✅ NDJSON data in response body
- ❌ Empty response
- ❌ Error message

## 📊 New Detailed Logs

I've added detailed logging to help debug. **Try sending another message** and look for these new logs:

```
🌐 [NDJSON] Fetching: http://127.0.0.1:5003/prompt
📡 [NDJSON] Response received: {
  status: 200,
  ok: true,
  headers: {...},
  bodyExists: true/false  ← Check this!
}
```

**If `bodyExists: false`:**
- Backend is returning 200 OK with no body
- This is a backend issue

**If `bodyExists: true` but still errors:**
- Look for subsequent logs showing what's happening

## 🎯 Most Common Solution

**Use your computer's actual IP instead of localhost:**

1. Find IP: `ipconfig getifaddr en0`
2. Update `.env`: 
   ```
   EXPO_PUBLIC_TEE_ENCLAVE_URL=http://192.168.1.X:5003
   ```
3. Restart app
4. Try again!

## 🆘 Still Not Working?

### Check Backend Logs

Look at your backend server logs when the request comes in. You should see:
- Request received
- Processing message
- Streaming response

If backend shows an error, that's your issue!

### Verify Backend URL

```bash
# Check what URL the app is using
cat .env | grep TEE_ENCLAVE_URL
```

Make sure:
- Port is correct (5003)
- URL is accessible
- No typos

### Test with a Mock Response

Temporarily test if streaming works by using a different backend:

```env
# Use a test backend if you have one
EXPO_PUBLIC_TEE_ENCLAVE_URL=https://your-test-backend.com
```

## ✅ Success Checklist

After fixing, you should see:

```
🌐 [NDJSON] Fetching: http://YOUR_IP:5003/prompt
📡 [NDJSON] Response received: { status: 200, ok: true, bodyExists: true }
✅ [NDJSON] Starting to read stream...
📦 [NDJSON] Chunk 1, size: 45 bytes
📝 [NDJSON] Parsed line: { w: ["Hello"] }
📦 [NDJSON] Chunk 2, size: 38 bytes
📝 [NDJSON] Parsed line: { w: [" world"] }
...
✅ [CHAT] Stream complete!
```

## 🚀 Next Steps

1. **Try using your IP instead of localhost** (most common fix)
2. **Test backend with curl** to verify it's working
3. **Send another message** in the app
4. **Check the detailed logs** in your terminal
5. **Look at backend logs** to see if it's receiving the request

The detailed logs will now show you exactly where the problem is! 🔍

