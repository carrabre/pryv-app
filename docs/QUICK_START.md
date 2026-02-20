# 🚀 Quick Start Guide

## ✅ Fixed Issues

1. **Invalid redirect URL error** - Fixed by configuring proper redirect URL for Thirdweb wallet
2. **Development workflow** - Set up dev client so you don't need to rebuild for every change!

## 📋 Next Steps

### 1. Create .env file

```bash
cp .env.example .env
```

Then edit `.env` and add your Thirdweb Client ID:
- Get it from: https://thirdweb.com/dashboard/settings
- Update: `EXPO_PUBLIC_THIRDWEB_CLIENT_ID=your_actual_client_id_here`

### 2. Build Development Client (ONE TIME ONLY)

```bash
npm run ios:dev
```

This will take a few minutes, but you'll **only need to do this once**!

### 3. Start Development (Daily Use - No Rebuild!)

```bash
npm start
```

Then press `i` to launch iOS simulator.

### 4. Make Changes Without Rebuilding! 🎉

Now you can:
- Edit any `.tsx`, `.ts`, or `.js` file
- Save the file
- App reloads automatically in seconds!

**No rebuilding required for 99% of development!**

## 🔍 What Changed?

### Fixed Files:
1. **`app/login.tsx`** - Added `redirectUrl: 'com.thirdweb.demo://wallet-callback'`
2. **`app/+native-intent.tsx`** - Allow wallet callbacks to pass through
3. **`package.json`** - Updated scripts to use dev client by default

### New Files:
- `.env.example` - Template for environment variables
- `DEVELOPMENT.md` - Detailed development guide
- `FIXES.md` - Technical details about the fixes
- `scripts/setup-dev.sh` - Optional automated setup script

## 🐛 Testing the Fix

After building with `npm run ios:dev`, try signing in:

1. Tap "Connect Wallet"
2. Choose Google, Email, or Passkey
3. Complete authentication
4. You should be redirected back to the app! ✅

The "Invalid redirect URL" error should be gone.

## 💡 Pro Tips

### When to Rebuild
You ONLY need to rebuild if you:
- Add/remove native dependencies
- Change `app.json`
- Modify iOS/Android native code
- Update Expo SDK

For everything else (99% of development), just save and reload! ⚡

### Useful Commands
```bash
npm start              # Start dev server
npm run dev            # Start with cleared cache
npm run ios:dev        # Rebuild iOS (rarely needed)
npm run android:dev    # Rebuild Android (rarely needed)
```

## 📖 More Information

- **DEVELOPMENT.md** - Full development workflow guide
- **FIXES.md** - Technical details about what was fixed
- **README.md** - Complete project documentation

## 🆘 Troubleshooting

**Problem:** Still getting redirect error
- Make sure you rebuilt the app after adding `.env`
- Verify your Thirdweb Client ID is correct
- Check that the bundle ID in Thirdweb dashboard matches `com.thirdweb.demo`

**Problem:** Metro bundler won't connect
- Run `npm run dev` to clear cache
- Make sure no other metro instances are running
- Restart the simulator/emulator

**Problem:** App won't reload after changes
- Check that you're using `npm start` (with `--dev-client` flag)
- Make sure the app was built with `npm run ios:dev`
- Try shaking the device to open dev menu and press "Reload"

---

Happy coding! 🎉 You can now develop quickly without constant rebuilds!

