import "react-native-get-random-values";
import "./lib/crypto/installNativeCrypto";

// Add polyfills for Node.js modules
if (typeof global.Buffer === 'undefined') {
  global.Buffer = require('buffer').Buffer;
}

if (typeof global.process === 'undefined') {
  global.process = require('process');
}

import "react-native-reanimated";
import "expo-router/entry";
