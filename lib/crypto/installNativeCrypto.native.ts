import { install } from 'react-native-quick-crypto';
import { installSubarraySafeGetRandomValues } from './getRandomValues';

// Installs react-native-quick-crypto as global.crypto. Its getRandomValues ignores the byteOffset
// of a subarray, so wrap it before anything else draws randomness.
install();
installSubarraySafeGetRandomValues();
