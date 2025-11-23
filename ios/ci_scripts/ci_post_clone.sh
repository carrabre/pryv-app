#!/bin/sh
set -euo pipefail
set -x

# Go from ios/ci_scripts to repo root
ROOT_DIR="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$ROOT_DIR"

echo "Working directory: $(pwd)"

# Ensure Node.js (and npm) is available
if ! command -v node >/dev/null 2>&1; then
  echo "Node.js not found; installing via Homebrew..."
  brew install node
else
  echo "Node.js version: $(node -v)"
fi

# Ensure CocoaPods is available
if ! command -v pod >/dev/null 2>&1; then
  echo "CocoaPods not found; installing via Homebrew..."
  brew install cocoapods
fi

echo "Installing npm dependencies..."
npm ci --legacy-peer-deps

echo "Running CocoaPods install for Xcode Cloud..."
cd ios
if command -v bundle >/dev/null 2>&1 && [ -f "../Gemfile" ]; then
  bundle exec pod install
else
  pod install
fi
