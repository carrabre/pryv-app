/**
 * Password Gate Screen
 * Requires password entry to access the app
 */

import React, { useState, useEffect, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  StatusBar,
  TextInput,
  KeyboardAvoidingView,
  ScrollView,
  Platform,
  Keyboard,
  TouchableOpacity,
  TouchableWithoutFeedback,
  Linking,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import AsyncStorage from '@react-native-async-storage/async-storage';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useThemeColor } from '@/hooks/useThemeColor';
import { useAccount } from '@/providers/AccountProvider';
import { useTheme } from '@/providers/ThemeProvider';
import { PryvLogo } from '@/components/PryvLogo';
import { ThemedButton } from '@/components/ThemedButton';
import { PASSWORD_GATE_ENABLED, APP_PASSWORD, TELEGRAM_URL } from '@/constants/api';
import { LoadingScreen } from '@/components/LoadingScreen';

const PASSWORD_STORAGE_PREFIX = 'pryv_password_verified_';
const KEYBOARD_SCROLL_DELAY = 150;

export default function PasswordGateScreen() {
  const router = useRouter();
  const { colorScheme } = useTheme();
  const { isAuthenticated, account } = useAccount();
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [isChecking, setIsChecking] = useState(true);
  const [keyboardVisible, setKeyboardVisible] = useState(false);
  const scrollViewRef = useRef<ScrollView>(null);
  
  const background = useThemeColor({}, 'background');
  const text = useThemeColor({}, 'text');
  const brandBlue = useThemeColor({}, 'brandBlue');
  const inputBorder = useThemeColor({}, 'icon');
  const insets = useSafeAreaInsets();
  const baseContentBottomPadding = keyboardVisible ? 60 : 130;
  const extraKeyboardPadding = insets.bottom + (keyboardVisible ? 12 : 24);
  const contentPaddingBottom = baseContentBottomPadding + extraKeyboardPadding;

  // Track keyboard visibility to add breathing room above the keyboard
  useEffect(() => {
    const showEvent = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvent = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';

    const showSub = Keyboard.addListener(showEvent, () => setKeyboardVisible(true));
    const hideSub = Keyboard.addListener(hideEvent, () => setKeyboardVisible(false));

    return () => {
      showSub.remove();
      hideSub.remove();
    };
  }, []);

  // When keyboard appears, ensure password section scrolls into view
  useEffect(() => {
    if (keyboardVisible) {
      const timer = setTimeout(() => {
        scrollViewRef.current?.scrollToEnd({ animated: true });
      }, KEYBOARD_SCROLL_DELAY);
      return () => clearTimeout(timer);
    }
  }, [keyboardVisible]);

  // Redirect to login if not authenticated - do this immediately without showing loading
  useEffect(() => {
    if (!isAuthenticated) {
      console.log('🔒 [PASSWORD GATE] Not authenticated, redirecting to login');
      router.replace('/login');
    }
  }, [isAuthenticated, router]);

  // Check if password has already been verified for this session
  useEffect(() => {
    const checkPasswordStatus = async () => {
      if (!isAuthenticated || !account) return;

      // If password gate is disabled, go to chat
      if (!PASSWORD_GATE_ENABLED) {
        console.log('⚠️ [PASSWORD GATE] Password gate disabled, redirecting to chat');
        router.replace('/chat');
        return;
      }

      try {
        // Check if password was verified for this specific wallet address
        const storageKey = `${PASSWORD_STORAGE_PREFIX}${account.address}`;
        const verified = await AsyncStorage.getItem(storageKey);
        
        if (verified === 'true') {
          console.log('✅ [PASSWORD GATE] Already verified for this session, redirecting to chat');
          router.replace('/chat');
        } else {
          console.log('🔒 [PASSWORD GATE] Password verification required for wallet:', account.address);
          setIsChecking(false);
        }
      } catch (err) {
        console.error('❌ [PASSWORD GATE] Error checking password status:', err);
        setIsChecking(false);
      }
    };

    checkPasswordStatus();
  }, [isAuthenticated, account, router]);

  // If not authenticated, don't render anything - let the redirect happen
  if (!isAuthenticated) {
    return null;
  }

  // Show loading shim while we determine access status (only when authenticated)
  if (!PASSWORD_GATE_ENABLED || isChecking) {
    return <LoadingScreen />;
  }

  const handleSubmitPassword = async () => {
    setError(null);

    if (!password.trim()) {
      setError('Please enter a password');
      return;
    }

    if (!account) {
      setError('Not authenticated. Please sign in again.');
      return;
    }

    if (password === APP_PASSWORD) {
      try {
        // Store password verification tied to this wallet address
        const storageKey = `${PASSWORD_STORAGE_PREFIX}${account.address}`;
        await AsyncStorage.setItem(storageKey, 'true');
        console.log('✅ [PASSWORD GATE] Password correct for wallet:', account.address);
        console.log('✅ [PASSWORD GATE] Granting access for this session');
        router.replace('/chat');
      } catch (err) {
        console.error('❌ [PASSWORD GATE] Error saving password status:', err);
        setError('An error occurred. Please try again.');
      }
    } else {
      console.log('❌ [PASSWORD GATE] Incorrect password');
      setError('Incorrect password. Please try again.');
      setPassword('');
    }
  };

  const handleTelegramPress = async () => {
    try {
      const canOpen = await Linking.canOpenURL(TELEGRAM_URL);
      if (canOpen) {
        await Linking.openURL(TELEGRAM_URL);
      } else {
        console.error('Cannot open Telegram URL:', TELEGRAM_URL);
      }
    } catch (err) {
      console.error('Error opening Telegram:', err);
    }
  };

  return (
    <View style={[styles.container, { backgroundColor: background }]}>
      <StatusBar
        barStyle={colorScheme === 'dark' ? 'light-content' : 'dark-content'}
      />
      
      {/* Subtle Background Overlay */}
      <View 
        style={[
          styles.backgroundOverlay,
          { 
            backgroundColor: colorScheme === 'dark' 
              ? 'rgba(26, 159, 255, 0.03)' 
              : 'rgba(26, 159, 255, 0.02)' 
          }
        ]} 
      />

      <KeyboardAvoidingView
        style={styles.container}
        behavior="height"
        keyboardVerticalOffset={Platform.OS === 'ios' ? insets.top : 0}
      >
        <TouchableWithoutFeedback onPress={Keyboard.dismiss} accessible={false}>
          <ScrollView
            ref={scrollViewRef}
            contentContainerStyle={[styles.content, { paddingBottom: contentPaddingBottom }]}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
          >
            {/* Logo and title */}
            <View style={styles.header}>
              <View style={styles.logoContainer}>
                <PryvLogo size={120} />
              </View>
              <View style={styles.titleContainer}>
                <Ionicons 
                  name="shield-checkmark" 
                  size={32} 
                  color={brandBlue} 
                  style={styles.titleIcon}
                />
                <Text style={[styles.title, { color: text }]}>
                  Private Beta Access
                </Text>
              </View>
              <Text style={[styles.subtitle, { color: text }]}>
                {/* Welcome to PRYV */}
              </Text>
            </View>

            {/* Main content card with glassmorphism */}
            <View style={styles.mainContent}>
              <View style={[styles.card, { 
                backgroundColor: colorScheme === 'dark' 
                  ? 'rgba(255, 255, 255, 0.03)' 
                  : 'rgba(255, 255, 255, 0.7)',
                borderColor: colorScheme === 'dark'
                  ? 'rgba(135, 206, 238, 0.2)'
                  : 'rgba(135, 206, 238, 0.3)',
                shadowColor: colorScheme === 'dark' ? brandBlue : '#000',
              }]}>
                
                {/* Telegram Section */}
                <View style={styles.telegramSection}>
                  <View style={styles.sectionHeader}>
                    <Ionicons 
                      name="people" 
                      size={28} 
                      color={brandBlue} 
                    />
                    <Text style={[styles.sectionTitle, { color: text }]}>
                      Join Our Community
                    </Text>
                  </View>
                  <Text style={[styles.sectionMessage, { color: text }]}>
                    This app is currently in private beta. Join our Telegram community to get the access password.
                  </Text>
                  
                  <TouchableOpacity 
                    style={[styles.telegramButton, { 
                      backgroundColor: '#0088cc',
                      shadowColor: '#0088cc',
                    }]}
                    onPress={handleTelegramPress}
                    activeOpacity={0.7}
                  >
                    <Ionicons name="paper-plane" size={20} color="#FFFFFF" />
                    <Text style={styles.telegramButtonText}>Join Telegram</Text>
                  </TouchableOpacity>
                </View>

                {/* Divider */}
                <View style={styles.dividerContainer}>
                  <View style={[styles.divider, { backgroundColor: inputBorder }]} />
                </View>

                {/* Password Section */}
                <View style={styles.passwordSection}>
                  <View style={styles.sectionHeader}>
                    <Ionicons 
                      name="key" 
                      size={28} 
                      color={brandBlue} 
                    />
                    <Text style={[styles.sectionTitle, { color: text }]}>
                      Enter Access Password
                    </Text>
                  </View>
                  
                  <View style={[styles.inputContainer, {
                    backgroundColor: colorScheme === 'dark' 
                      ? 'rgba(255, 255, 255, 0.03)' 
                      : 'rgba(26, 159, 255, 0.03)',
                    borderColor: error ? '#ff4444' : inputBorder,
                  }]}>
                    <Ionicons 
                      name="lock-closed" 
                      size={20} 
                      color={inputBorder} 
                      style={styles.inputIconLeft}
                    />
                    <TextInput
                      style={[styles.input, { color: text }]}
                      placeholder="Password from Telegram"
                      placeholderTextColor={inputBorder}
                      secureTextEntry
                      value={password}
                      onChangeText={setPassword}
                      onSubmitEditing={handleSubmitPassword}
                      onFocus={() => scrollViewRef.current?.scrollToEnd({ animated: true })}
                      autoCapitalize="none"
                      autoCorrect={false}
                      returnKeyType="done"
                    />
                  </View>

                  {error && (
                    <View style={styles.errorContainer}>
                      <Ionicons name="alert-circle" size={18} color="#ff4444" />
                      <Text style={styles.errorText}>{error}</Text>
                    </View>
                  )}

                  <View style={styles.buttonWrapper}>
                    <ThemedButton
                      onPress={handleSubmitPassword}
                      title="Submit"
                    />
                  </View>
                </View>
              </View>
            </View>

          </ScrollView>
        </TouchableWithoutFeedback>
      </KeyboardAvoidingView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  backgroundOverlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
  },
  content: {
    flexGrow: 1,
    paddingHorizontal: 32,
    paddingTop: 50,
    paddingBottom: 130,
  },
  header: {
    alignItems: 'center',
    marginBottom: 48,
  },
  logoContainer: {
    marginBottom: 24,
    shadowColor: '#87CEEE',
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.3,
    shadowRadius: 16,
    elevation: 12,
  },
  titleContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    marginBottom: 8,
  },
  titleIcon: {
    opacity: 0.9,
  },
  title: {
    fontSize: 26,
    fontWeight: '700',
    textAlign: 'center',
    letterSpacing: 0.3,
  },
  subtitle: {
    fontSize: 15,
    opacity: 0.6,
    textAlign: 'center',
    fontWeight: '500',
    marginTop: 4,
  },
  mainContent: {
    width: '100%',
    alignItems: 'center',
  },
  card: {
    width: '100%',
    maxWidth: 480,
    borderRadius: 32,
    padding: 40,
    shadowOffset: { width: 0, height: 12 },
    shadowOpacity: 0.15,
    shadowRadius: 32,
    elevation: 16,
    borderWidth: 1.5,
    overflow: 'hidden',
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    marginBottom: 16,
    justifyContent: 'center',
  },
  sectionTitle: {
    fontSize: 20,
    fontWeight: '600',
    letterSpacing: 0.2,
  },
  telegramSection: {
    alignItems: 'center',
    marginBottom: 32,
  },
  sectionMessage: {
    fontSize: 14,
    lineHeight: 21,
    textAlign: 'center',
    opacity: 0.7,
    marginBottom: 24,
    paddingHorizontal: 4,
    fontWeight: '400',
  },
  telegramButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 16,
    paddingHorizontal: 40,
    borderRadius: 20,
    gap: 12,
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.35,
    shadowRadius: 12,
    elevation: 8,
    minWidth: 200,
  },
  telegramButtonText: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '600',
    letterSpacing: 0.5,
  },
  dividerContainer: {
    marginVertical: 32,
  },
  divider: {
    height: 1,
    opacity: 0.1,
  },
  passwordSection: {
    width: '100%',
    alignItems: 'center',
  },
  inputContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    width: '100%',
    marginBottom: 16,
    marginTop: 8,
    borderWidth: 1.5,
    borderRadius: 16,
    paddingHorizontal: 18,
    height: 56,
  },
  inputIconLeft: {
    marginRight: 12,
  },
  input: {
    flex: 1,
    fontSize: 15,
    fontWeight: '500',
  },
  errorContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    marginBottom: 16,
    paddingHorizontal: 16,
    paddingVertical: 10,
    backgroundColor: 'rgba(255, 68, 68, 0.08)',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: 'rgba(255, 68, 68, 0.2)',
  },
  errorText: {
    fontSize: 13,
    color: '#ff4444',
    fontWeight: '500',
  },
  buttonWrapper: {
    marginTop: 12,
    width: '100%',
    flexDirection: 'row',
  },
});
