# How to View Chat Logs & Verify It's Working

I've added comprehensive logging throughout the app! Here's how to see them and what to look for.

## 📺 Where to See Logs

### Option 1: Terminal (Easiest!)

When you run `npm start`, all logs appear directly in your terminal with emoji icons:

```
🚀 [CHAT] Starting chat request
📝 [CHAT] User message created
🌐 [CHAT] Sending request to: https://...
📦 [CHAT] Payload: {...}
🔄 [CHAT] Starting stream
💬 [CHAT] Streaming words, total length: 45
✅ [CHAT] Stream complete!
🎉 [CHAT] Chat complete, status: ready
```

**Just look at your terminal where `npm start` is running!**

### Option 2: React Native Debugger

1. With app running, press `j` in the terminal
2. Or in simulator: `Cmd + D` → "Debug"
3. Chrome DevTools will open
4. Click the **Console** tab
5. All logs with emojis will appear there

### Option 3: iOS Simulator Console

```bash
# In a new terminal window:
xcrun simctl spawn booted log stream --predicate 'eventMessage contains "CHAT"'
```

## 🔍 What to Look For

### ✅ Successful Chat Flow

When chat is working, you'll see this sequence:

```
1. 📤 [CHAT SCREEN] Submitting message: {...}
2. 🚀 [CHAT] Starting chat request: {...}
3. 📝 [CHAT] User message created: abc123
4. 🌐 [CHAT] Sending request to: https://your-backend.com/prompt
5. 📦 [CHAT] Payload: { ... }
6. 🔄 [CHAT] Starting stream, ID: xyz789
7. 💬 [CHAT] Streaming words, total length: 10
8. 💬 [CHAT] Streaming words, total length: 25
9. 💬 [CHAT] Streaming words, total length: 50
10. ✅ [CHAT] Stream complete! Message: ...
11. 🎉 [CHAT] Chat complete, status: ready
12. ✅ [CHAT SCREEN] Message submitted successfully
```

### ❌ Errors to Watch For

**Backend Not Configured:**
```
❌ [CHAT] TEE enclave URL not configured
```
**Fix:** Check your `.env` file has `EXPO_PUBLIC_TEE_ENCLAVE_URL`

**Network Error:**
```
❌ [CHAT] Stream error: Network request failed
```
**Fix:** Check backend is running and accessible

**Authentication Error:**
```
❌ [CHAT] Stream error: Unauthorized
```
**Fix:** Check your authentication is working

## 🧪 Test the Chat

### Step 1: Open the App
```bash
npm start
# Press 'i' for iOS
```

### Step 2: Log In
Watch for:
```
🔐 [LOGIN] User not authenticated, showing login screen
# ... after logging in ...
✅ [LOGIN] Authentication successful! Redirecting to chat...
👤 [LOGIN] User authenticated
```

### Step 3: Send a Test Message
Type: "Hello, can you hear me?"

Watch terminal for the log sequence above!

### Step 4: Check Each Stage

**User Input Captured:**
```
📤 [CHAT SCREEN] Submitting message: { prompt: "Hello, can you hear me?", ... }
```

**Request Sent:**
```
🌐 [CHAT] Sending request to: https://...
📦 [CHAT] Payload: { ... }
```

**Streaming Started:**
```
🔄 [CHAT] Starting stream, ID: ...
💬 [CHAT] Streaming words, total length: ...
```

**Response Complete:**
```
✅ [CHAT] Stream complete!
🎉 [CHAT] Chat complete, status: ready
```

## 🎯 Quick Debug Checklist

- [ ] Terminal shows logs when you send a message
- [ ] You see: `📤 [CHAT SCREEN] Submitting message`
- [ ] You see: `🌐 [CHAT] Sending request to:`
- [ ] Request URL matches your backend
- [ ] You see: `💬 [CHAT] Streaming words`
- [ ] You see: `✅ [CHAT] Stream complete!`
- [ ] Message appears in chat UI

## 📊 Understanding Log Categories

| Emoji | Category | What It Means |
|-------|----------|---------------|
| 🚀 | Start | Chat request initiated |
| 📝 | Message | Message created/stored |
| 🌐 | Network | API request sent |
| 📦 | Payload | Request data |
| 🔄 | Stream | Streaming started |
| 💬 | Streaming | Words being received |
| ✅ | Success | Operation completed |
| 🎉 | Complete | Chat fully done |
| ❌ | Error | Something failed |
| ⚠️ | Warning | Blocked/prevented |
| 🔐 | Auth | Authentication |
| 🔒 | Security | Not authenticated |

## 🐛 Common Issues & What Logs Show

### Issue: No Response from AI

**Logs Show:**
```
📤 [CHAT SCREEN] Submitting message
🚀 [CHAT] Starting chat request
# ... then nothing
```

**Problem:** Backend not responding
**Check:** `.env` file, backend is running

### Issue: Fast Fail

**Logs Show:**
```
📤 [CHAT SCREEN] Submitting message
🚀 [CHAT] Starting chat request
❌ [CHAT] Stream error: ...
```

**Problem:** Error from backend
**Check:** The error message for details

### Issue: Partial Response

**Logs Show:**
```
🔄 [CHAT] Starting stream
💬 [CHAT] Streaming words, total length: 50
# ... then stops, no complete
```

**Problem:** Stream interrupted
**Check:** Network connection, backend logs

## 💡 Pro Tips

1. **Keep terminal visible** while testing - logs appear in real-time
2. **Watch for emojis** - easy to spot in log output
3. **Check timestamps** - make sure logs are fresh (not cached)
4. **Clear console** - `Cmd + K` in terminal for clean slate
5. **Filter logs** - In terminal search for "[CHAT]" to see only chat logs

## 🎬 Example Real Session

Here's what a successful chat looks like in the logs:

```bash
✅ [CHAT SCREEN] Authenticated, user: 0x1234...
📤 [CHAT SCREEN] Submitting message: { prompt: "What is AI?", model: "gpt-5.1", ... }
🚀 [CHAT] Starting chat request: { prompt: "What is AI?", modelId: "gpt-5.1", ... }
📝 [CHAT] User message created: msg_abc123
🌐 [CHAT] Sending request to: https://backend.com/prompt
📦 [CHAT] Payload: {
  "context": "",
  "message": { ... },
  "modelId": "gpt-5.1",
  ...
}
🔄 [CHAT] Starting stream, ID: stream_xyz789
💬 [CHAT] Streaming words, total length: 15
💬 [CHAT] Streaming words, total length: 42
💬 [CHAT] Streaming words, total length: 89
✅ [CHAT] Stream complete! Message: AI stands for Artificial Intelligence...
🎉 [CHAT] Chat complete, status: ready
💬 [CHAT SCREEN] Messages updated, count: 2
✅ [CHAT SCREEN] Message submitted successfully
```

**That's a perfect chat! 🎉**

## 🆘 Still Not Working?

If you see the logs but chat doesn't work:

1. **Copy the error logs** from terminal
2. **Check the payload** - is it being sent correctly?
3. **Test backend directly** - Try a curl command to `/prompt`
4. **Check environment** - `cat .env` to verify backend URL

The logs tell you exactly where the problem is! 🔍

