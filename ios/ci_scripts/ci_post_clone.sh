#!/bin/sh

# Xcode Cloud Post-Clone Script
# This script runs after Xcode Cloud clones the repository
# It installs CocoaPods dependencies needed for building

set -e

echo "🔧 Installing CocoaPods dependencies..."

# Navigate to iOS directory using Xcode Cloud environment variable
# CI_PRIMARY_REPOSITORY_PATH is the root of the cloned repository
if [ -n "$CI_PRIMARY_REPOSITORY_PATH" ]; then
    cd "$CI_PRIMARY_REPOSITORY_PATH/ios"
else
    # Fallback: script is in ios/ci_scripts, so go up one level
    cd "$(dirname "$0")/.."
fi

echo "📍 Current directory: $(pwd)"

# Install CocoaPods dependencies
echo "📦 Running pod install..."
pod install

echo "✅ CocoaPods installation complete"

