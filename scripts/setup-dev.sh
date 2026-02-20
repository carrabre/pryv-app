#!/bin/bash

# Development Setup Script
# Run this once to set up your development environment

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd -- "${SCRIPT_DIR}/.." && pwd)"
cd "$REPO_ROOT" || exit 1

echo "🚀 Setting up Expo development environment..."

# Check if .env exists
if [ ! -f .env ]; then
    echo "📝 Creating .env file from template..."
    cp .env.example .env
    echo "⚠️  Please edit .env and add your EXPO_PUBLIC_THIRDWEB_CLIENT_ID"
    echo "   Get it from: https://thirdweb.com/dashboard/settings"
else
    echo "✅ .env file already exists"
fi

# Check if node_modules exists
if [ ! -d node_modules ]; then
    echo "📦 Installing dependencies..."
    npm install
else
    echo "✅ Dependencies already installed"
fi

echo ""
echo "✨ Setup complete! Next steps:"
echo ""
echo "1. Edit .env and add your Thirdweb Client ID"
echo "2. Build the development client (ONE TIME):"
echo "   npm run ios:dev    # for iOS"
echo "   npm run android:dev  # for Android"
echo ""
echo "3. After building, you can develop without rebuilding:"
echo "   npm start"
echo ""
echo "📖 See docs/DEVELOPMENT.md for more details"

