#!/bin/bash
set -euo pipefail
set -x

echo "Running ci_post_clone.sh from ios/ci_scripts"

# cd out of ios/ci_scripts into project root
cd "$(dirname "$0")/../.."
echo "Working directory: $(pwd)"

# Ensure UTF-8 locale so CocoaPods does not crash on normalization
export LANG=en_US.UTF-8

# Install JS deps using Yarn (preferred) or npm fallback
if command -v yarn >/dev/null 2>&1; then
  echo "Installing JS dependencies with yarn..."
  yarn install --frozen-lockfile
elif command -v npm >/dev/null 2>&1; then
  echo "Yarn missing. Installing JS dependencies with npm..."
  npm ci --legacy-peer-deps || npm install --legacy-peer-deps
else
  echo "Neither yarn nor npm found. Installing Node + Yarn via Homebrew..."
  brew install node yarn
  yarn install --frozen-lockfile
fi

# Install CocoaPods if missing
if ! command -v pod >/dev/null 2>&1; then
  echo "Installing CocoaPods..."
  sudo gem install cocoapods
fi

# Install Pods for the iOS target
if [ -f "ios/Podfile" ]; then
  echo "Running pod install in ios/..."
  cd ios
  pod install
else
  echo "No Podfile found at ios/Podfile; skipping pod install."
fi

