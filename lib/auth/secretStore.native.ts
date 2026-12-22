import * as SecureStore from 'expo-secure-store';

// Sign-in secrets: device-only Keychain class on iOS, Keystore on Android.
const OPTIONS = {
  keychainService: 'pryv.auth.v1',
  keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
};

export const loadSecret = (name: string) => SecureStore.getItemAsync(name, OPTIONS);
export const saveSecret = (name: string, value: string) => SecureStore.setItemAsync(name, value, OPTIONS);
export const deleteSecret = (name: string) => SecureStore.deleteItemAsync(name, OPTIONS);
