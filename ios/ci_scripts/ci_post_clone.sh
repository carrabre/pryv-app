#!/bin/sh

# Xcode Cloud Post-Clone Script
# This script runs after Xcode Cloud clones the repository
# It installs Node.js, npm dependencies, and CocoaPods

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

# Install Node.js
echo "📦 Installing Node.js..."

# First, check if node is already available
if command -v node > /dev/null 2>&1; then
    echo "✅ Node.js already installed: $(node --version)"
else
    # Try to install via Homebrew with environment variables to reduce network calls
    echo "📦 Setting up Homebrew..."
    export HOMEBREW_NO_AUTO_UPDATE=1
    export HOMEBREW_NO_INSTALL_CLEANUP=1
    export HOMEBREW_NO_ANALYTICS=1
    
    echo "📦 Installing Node.js via Homebrew..."
    if brew install node; then
        echo "✅ Node.js installed successfully via Homebrew"
    else
        echo "⚠️  Homebrew installation failed, trying direct download..."
        
        # Fallback: Download and install Node.js directly
        NODE_VERSION="20.18.0"
        NODE_PKG="node-v${NODE_VERSION}.pkg"
        NODE_URL="https://nodejs.org/dist/v${NODE_VERSION}/${NODE_PKG}"
        
        echo "📦 Downloading Node.js ${NODE_VERSION}..."
        curl -o /tmp/${NODE_PKG} ${NODE_URL}
        
        echo "📦 Installing Node.js from package..."
        sudo installer -pkg /tmp/${NODE_PKG} -target /
        
        # Add Node to PATH
        export PATH="/usr/local/bin:$PATH"
        
        echo "✅ Node.js installed successfully via direct download"
    fi
fi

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

