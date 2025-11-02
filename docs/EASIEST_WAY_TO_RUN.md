# ✅ Easiest Way to Run Your App Right Now

You're hitting code signing issues. Here are your options from easiest to most complete:

---

## 🎯 OPTION 1: Fix in Xcode (RECOMMENDED - 2 minutes)

**Xcode should be open now.** If not, run: `open ios/PryvChat.xcworkspace`

### In Xcode:

1. **Click on "PryvChat"** in the left sidebar (the blue project icon at the very top)

2. **Select the "PryvChat" target** (under TARGETS in the main panel)

3. **Click on "Signing & Capabilities"** tab at the top

4. **Check the box**: ✅ **"Automatically manage signing"**

5. **For "Team"**: Select **"None"** (simulators don't need a team!)

6. **At the top toolbar**, click the device dropdown (next to the ▶️ button)
   - Make sure it shows **"iPhone 16 Pro"** or another **simulator**
   - Should NOT say your physical device name

7. **Click the Play button** (▶️) at the top left

**Done!** Your app should build and launch in the simulator!

---

## 🎯 OPTION 2: Command Line Fix (If Xcode doesn't work)

If the Xcode GUI is confusing, try this:

### Step 1: Install Expo Dev Client helper

```bash
cd /Users/REDACTED/Documents/GitHub/expo-starter
npm install -g eas-cli
```

### Step 2: Use the regular start command

```bash
# Start the dev server
npm start

# In the terminal, press 'i' to open iOS simulator
# The app should launch without signing issues
```

---

## 🎯 OPTION 3: Quick Test with Web (Fastest)

While you fix iOS, you can test the web version:

```bash
npm start
# Press 'w' for web browser
```

This lets you test your login changes immediately!

---

## 🎯 OPTION 4: Use Expo Go (Limited - Won't fix your error)

⚠️ **NOTE**: Expo Go won't work with Thirdweb authentication, but you can use it to see the UI:

1. Download "Expo Go" app on your iPhone from App Store
2. Run: `npm start`
3. Scan the QR code with your Camera app
4. You'll see the UI but authentication won't work

---

## ❓ Why Is This Happening?

When we changed your bundle ID to `com.pryv.xyz`, the Xcode project needs to be configured to either:
- Use automatic signing (easiest - what Option 1 does)
- Have a development team specified
- Use manual signing with certificates

For **simulator builds**, you don't need any Apple Developer account or certificates - just automatic signing with "None" as the team!

---

## 🎉 After It Works

Once you get the app running in the simulator:

1. You'll still see the "Failed to verify verification code" error
2. That's because you need to **add `com.pryv.xyz` to your Thirdweb dashboard**:
   - Go to: https://thirdweb.com/dashboard/settings/api-keys
   - Add `com.pryv.xyz` to allowed bundle IDs
   - Save

3. Restart your app and authentication should work!

---

## 🆘 Still Stuck?

Try the nuclear option:

```bash
cd /Users/REDACTED/Documents/GitHub/expo-starter

# 1. Clean everything
rm -rf ios android .expo node_modules

# 2. Reinstall
npm install

# 3. Rebuild
npx expo prebuild --clean

# 4. Open Xcode and configure signing (Option 1 above)
open ios/PryvChat.xcworkspace

# 5. Build from Xcode
```

---

## 📱 What About My Phone?

For now, get it working in the **simulator first**. Once that works:
- Physical iPhone requires an Apple ID (free) or Apple Developer account ($99/year)
- See `RUN_ON_PHONE.md` for full physical device instructions
- Simulator is perfect for development though!

