#!/bin/sh

# Xcode Cloud Post-Clone Script
# This script runs after Xcode Cloud clones the repository
# It installs CocoaPods dependencies needed for building

set -e

echo "🔧 Installing CocoaPods dependencies..."

# Navigate to iOS directory
cd $CI_WORKSPACE/ios

# Install CocoaPods dependencies
pod install

echo "✅ CocoaPods installation complete"

