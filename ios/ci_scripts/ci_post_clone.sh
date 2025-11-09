#!/bin/sh

# Xcode Cloud Post-Clone Script
# This script runs after Xcode Cloud clones the repository
# It installs Node.js and npm dependencies, then CocoaPods

set -e

echo "🔧 Setting up build environment for Expo app..."

# Navigate to repository root using Xcode Cloud environment variable
if [ -n "$CI_PRIMARY_REPOSITORY_PATH" ]; then
    cd "$CI_PRIMARY_REPOSITORY_PATH"
else
    # Fallback: script is in ios/ci_scripts, so go up two levels
    cd "$(dirname "$0")/../.."
fi

echo "📍 Repository root: $(pwd)"

# Install Node.js using Homebrew (available on Xcode Cloud)
echo "📦 Installing Node.js..."
brew install node

# Verify Node installation
echo "✅ Node version: $(node --version)"
echo "✅ npm version: $(npm --version)"

# Install npm dependencies
echo "📦 Installing npm dependencies..."
npm install --legacy-peer-deps

echo "✅ npm dependencies installed"

# Navigate to iOS directory
cd ios
echo "📍 iOS directory: $(pwd)"

# Install CocoaPods dependencies
echo "📦 Running pod install..."
pod install

echo "✅ CocoaPods installation complete"
echo "🎉 Build environment setup complete!"

