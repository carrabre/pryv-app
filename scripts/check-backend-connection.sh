#!/bin/bash

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd -- "${SCRIPT_DIR}/.." && pwd)"
cd "$REPO_ROOT" || exit 1

echo "🔍 Backend Connection Diagnostic"
echo "================================"
echo ""

# Check if .env exists
if [ -f .env ]; then
    echo "✅ .env file found"
    echo ""
    echo "📋 Environment Configuration:"
    grep EXPO_PUBLIC_TEE_ENCLAVE_URL .env || echo "❌ EXPO_PUBLIC_TEE_ENCLAVE_URL not found in .env"
    echo ""
else
    echo "❌ .env file NOT found!"
    echo "Please create a .env file with:"
    echo "EXPO_PUBLIC_TEE_ENCLAVE_URL=http://YOUR_BACKEND_URL"
    echo ""
    exit 1
fi

# Extract the URL
BACKEND_URL=$(grep EXPO_PUBLIC_TEE_ENCLAVE_URL .env | cut -d '=' -f2)

if [ -z "$BACKEND_URL" ]; then
    echo "❌ EXPO_PUBLIC_TEE_ENCLAVE_URL is not set in .env"
    exit 1
fi

echo "🌐 Backend URL: $BACKEND_URL"
echo ""

# Test backend connectivity
echo "🧪 Testing backend connectivity..."
echo ""

# Test health endpoint
echo "1. Testing /health endpoint:"
if curl -s -f -m 5 "$BACKEND_URL/health" > /dev/null 2>&1; then
    echo "   ✅ Backend is reachable!"
    curl -s "$BACKEND_URL/health" | head -5
else
    echo "   ❌ Cannot reach backend at $BACKEND_URL/health"
    echo ""
    echo "Possible issues:"
    echo "  • Backend server is not running"
    echo "  • URL is incorrect"
    echo "  • Firewall is blocking the connection"
    echo ""
    echo "For iOS Simulator: Use http://localhost:PORT"
    echo "For Android Emulator: Use http://10.0.2.2:PORT"
    echo "For Physical Device: Use http://YOUR_LOCAL_IP:PORT"
fi
echo ""

# Test user-hash endpoint (will return error but at least should connect)
echo "2. Testing /user-hash endpoint connectivity:"
HTTP_CODE=$(curl -s -o /dev/null -w "%{http_code}" -m 5 "$BACKEND_URL/user-hash?walletAddress=test&message=test&signature=test" 2>/dev/null)
if [ "$HTTP_CODE" -eq "000" ]; then
    echo "   ❌ Cannot connect to backend"
else
    echo "   ✅ Backend is responding (HTTP $HTTP_CODE)"
fi
echo ""

# Get local IP for reference
echo "📍 Your Local IP Addresses:"
if [[ "$OSTYPE" == "darwin"* ]]; then
    # macOS
    ifconfig | grep "inet " | grep -v 127.0.0.1 | awk '{print "   " $2}'
else
    # Linux
    hostname -I | tr ' ' '\n' | grep -v '^$' | awk '{print "   " $1}'
fi
echo ""

echo "💡 Quick Reference:"
echo "   iOS Simulator:     http://localhost:8000"
echo "   Android Emulator:  http://10.0.2.2:8000"
echo "   Physical Device:   http://[YOUR_LOCAL_IP]:8000"
echo ""

# Platform detection
echo "🎯 Recommendations:"
if [[ "$BACKEND_URL" == *"localhost"* ]]; then
    echo "   • Your URL uses 'localhost' - This works for iOS Simulator only"
    echo "   • For Android Emulator, use: http://10.0.2.2:PORT"
elif [[ "$BACKEND_URL" == *"10.0.2.2"* ]]; then
    echo "   • Your URL uses '10.0.2.2' - This works for Android Emulator only"
    echo "   • For iOS Simulator, use: http://localhost:PORT"
elif [[ "$BACKEND_URL" == *"192.168"* ]] || [[ "$BACKEND_URL" == *"10.0.0"* ]]; then
    echo "   • Your URL uses a local IP - This should work for physical devices"
    echo "   • Make sure your device is on the same WiFi network"
else
    echo "   • Your URL appears to be a remote server"
    echo "   • Make sure it's accessible from your device"
fi
echo ""

echo "✅ Diagnostic Complete!"
echo ""
echo "If backend is not reachable:"
echo "1. Start your backend server"
echo "2. Update .env with correct URL"
echo "3. Restart Expo: npx expo start -c"

