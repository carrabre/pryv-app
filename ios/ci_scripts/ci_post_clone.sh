#!/bin/bash
set -e
set -x

echo "Running ci_post_clone.sh from ios/ci_scripts"

# cd out of ios/ci_scripts into main project directory
cd "$(dirname "$0")/../.."

echo "Working directory: $(pwd)"

# 1) Make sure Node + CocoaPods exist (for React Native + Pods)
if ! command -v node >/dev/null 2>&1 || ! command -v pod >/dev/null 2>&1; then
  echo "Installing Node and CocoaPods via Homebrew..."
  brew install node cocoapods
fi

# 2) Install JS deps
echo "Installing npm dependencies..."
# prefer ci, fall back to install
if command -v npm >/dev/null 2>&1; then
  npm ci --legacy-peer-deps || npm install
else
  echo "npm not found even after brew install node"
fi

# 3) Install Pods for the iOS project
if [ -f "ios/Podfile" ]; then
  echo "Running pod install in ios/..."
  cd ios
  pod install
else
  echo "No Podfile found at ios/Podfile; skipping pod install."
fi
