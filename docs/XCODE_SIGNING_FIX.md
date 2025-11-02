# Fix Xcode Code Signing for iOS Simulator

## The Problem

You're getting: "No code signing certificates are available to use"

This happens even for simulators when Xcode project settings aren't configured properly.

## Quick Fix (In Xcode - Now Open)

Xcode should be opening now. Follow these steps:

### Step 1: Select the Project
1. In the left sidebar, click on **"PryvChat"** (the blue project icon at the top)
2. Make sure you're in the **"Signing & Capabilities"** tab

### Step 2: Enable Automatic Signing
1. Under "Signing", check the box: **"Automatically manage signing"**
2. In the "Team" dropdown, select: **"None"** or **"Add an Account..."**
   - If you don't have an Apple Developer account, select **"None"**
   - For simulator builds, you don't need a paid account!

### Step 3: Configure for Both Targets
Do the above for BOTH targets:
1. **PryvChat** (main app)
2. **PryvChatTests** (if it exists)

### Step 4: Select Simulator as Destination
1. At the top of Xcode, click the device selector (next to the Play button)
2. Choose: **"iPhone 16 Pro"** or any other simulator
3. Make sure it says "Simulator" not a physical device

### Step 5: Build
Click the **Play** button (▶️) in the top left

---

## Alternative: Command Line Fix

If Xcode isn't working, try this simpler approach:

```bash
# Just use the standard iOS command
npm run ios
```

This should automatically build for simulator without requiring certificates!

---

## For Physical Device (Later)

If you want to run on a real iPhone:

### Option 1: Free Apple ID (Limited)
1. Sign in to Xcode with your Apple ID (free)
2. Go to Xcode → Settings → Accounts
3. Add your Apple ID
4. Back in Signing & Capabilities, select your Apple ID as Team
5. This gives you 7 days of testing on your device

### Option 2: Apple Developer Program ($99/year)
1. Join: https://developer.apple.com/programs/
2. Sign in to Xcode with your Developer account
3. Full access to deploy to your devices + App Store

---

## Still Having Issues?

Try this command to reset and rebuild:

```bash
# Clean everything
cd /Users/REDACTED/Documents/GitHub/expo-starter
rm -rf ios android .expo

# Try the simple iOS build
npm run ios
```

This builds specifically for simulator and shouldn't ask for certificates!

