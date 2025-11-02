# Debugging Guide - View Logs & Troubleshoot

## 📱 Viewing Logs in Development

### Method 1: Terminal Logs (Easiest)
When you run `npm start`, logs appear directly in your terminal:
- Yellow warnings
- Red errors
- Console.log outputs

### Method 2: Expo Dev Tools
1. Run `npm start`
2. Look for the URL in terminal (usually `http://localhost:8081`)
3. Open in browser to see Metro bundler logs

### Method 3: React Native Debugger
1. Press `j` in the Expo terminal to open debugger
2. Or shake your device and select "Debug"
3. Chrome DevTools will open with full console

### Method 4: Device Logs

**iOS Simulator:**
```bash
# View all logs
xcrun simctl spawn booted log stream --level=debug

# Filter for your app
xcrun simctl spawn booted log stream --predicate 'processImagePath contains "Expo"'
```

**Android Emulator:**
```bash
# View all logs
adb logcat

# Filter for React Native
adb logcat *:S ReactNative:V ReactNativeJS:V

# Clear and view fresh
adb logcat -c && adb logcat
```

## 🐛 Common Errors & Solutions

### "Failed to verify verification code"

**Causes:**
1. Bundle ID not authorized in Thirdweb
2. App not rebuilt after bundle ID change
3. Network issues

**Solution:**
1. Go to https://thirdweb.com/dashboard/settings/api-keys
2. Click your API key
3. Add `com.pryv.xyz` to allowed bundle IDs (both iOS & Android)
4. Save changes
5. Rebuild your app:
   ```bash
   rm -rf ios android .expo
   npm run ios:dev  # or npm run android:dev
   ```

### "BUNDLE_UNAUTHORIZED"

**Solution:** Add your bundle ID to Thirdweb dashboard (see above)

### "Network request failed"

**Solution:**
- Check `.env` file has correct `EXPO_PUBLIC_TEE_ENCLAVE_URL`
- Make sure backend is accessible
- Try pinging the backend URL

### Build Errors

**Solution:**
```bash
# Clean everything
rm -rf node_modules package-lock.json ios android .expo
npm install
npm run ios:dev  # or android:dev
```

## 🔧 Debug Mode Tips

### Add Console Logs
In your code:
```typescript
console.log('Debug:', yourVariable);
console.warn('Warning:', yourData);
console.error('Error:', yourError);
```

### Check Network Requests
Add this to your login screen temporarily:
```typescript
console.log('Thirdweb Client ID:', process.env.EXPO_PUBLIC_THIRDWEB_CLIENT_ID);
console.log('Backend URL:', process.env.EXPO_PUBLIC_TEE_ENCLAVE_URL);
```

### React Native DevTools
1. Press `m` in terminal to open dev menu
2. Enable "Show Perf Monitor" to see FPS
3. Enable "Show Inspector" to inspect elements

## 📱 Running on Physical Device

See `RUN_ON_PHONE.md` for detailed instructions.

## 🆘 Still Having Issues?

1. **Clear cache and restart:**
   ```bash
   npx expo start --clear
   ```

2. **Check environment variables:**
   ```bash
   cat .env
   ```
   Make sure you have:
   - `EXPO_PUBLIC_THIRDWEB_CLIENT_ID`
   - `EXPO_PUBLIC_TEE_ENCLAVE_URL`

3. **Verify bundle ID matches everywhere:**
   - `app.json` → check `bundleIdentifier` and `package`
   - `app/login.tsx` → check auth config
   - Thirdweb dashboard → check allowed bundle IDs

4. **Test with a fresh build:**
   ```bash
   # Delete app from device/simulator
   # Then rebuild
   npm run ios:dev
   ```

