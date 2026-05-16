import React, { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import {
  ActivityIndicator,
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useConnect } from 'thirdweb/react';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { chain, client, createAuthWallet, type PryvSocialAuthOption } from '@/lib/thirdweb';
import {
  getFriendlyThirdwebAuthErrorMessage,
  isValidEmailAddress,
  sendEmailCode,
} from '@/lib/thirdwebAuth';
import { useThemeColor } from '@/hooks/useThemeColor';
import { useAccount } from '@/providers/AccountProvider';
import { useTheme } from '@/providers/ThemeProvider';
import {
  LockIcon,
  LogoApple,
  LogoFacebook,
  LogoGoogle,
  LogoTelegram,
  LogoX,
  XIcon,
} from '@/components/icons';
import { PryvBrandBall } from '@/components/chat/PryvBrandBall';

interface AuthSheetProps {
  showScrim?: boolean;
  allowDismiss?: boolean;
  onDismiss?: () => void;
}

type EmailPanelState = 'closed' | 'request' | 'verify';
type PendingMethod = PryvSocialAuthOption | 'email-send' | 'email-verify' | null;

const EMAIL_CODE_LENGTH = 6;
const SOCIAL_AUTH_TILES: readonly {
  provider: PryvSocialAuthOption;
  label: string;
  renderIcon: (isDarkMode: boolean) => ReactNode;
}[] = [
  {
    provider: 'google',
    label: 'Continue with Google',
    renderIcon: () => <LogoGoogle size={24} />,
  },
  {
    provider: 'apple',
    label: 'Continue with Apple',
    renderIcon: (isDarkMode) => (
      <LogoApple size={24} color={isDarkMode ? '#F4F4F5' : '#111111'} />
    ),
  },
  {
    provider: 'facebook',
    label: 'Continue with Facebook',
    renderIcon: () => <LogoFacebook size={24} />,
  },
  {
    provider: 'x',
    label: 'Continue with X',
    renderIcon: (isDarkMode) => (
      <View style={[styles.xBadge, isDarkMode && styles.xBadgeDark]}>
        <LogoX size={14} color="#FFFFFF" />
      </View>
    ),
  },
  {
    provider: 'telegram',
    label: 'Continue with Telegram',
    renderIcon: () => <LogoTelegram size={24} />,
  },
];

function SocialAuthTile({
  backgroundColor,
  borderColor,
  busy,
  children,
  disabled,
  label,
  onPress,
  spinnerColor,
}: {
  backgroundColor: string;
  borderColor: string;
  busy: boolean;
  children: ReactNode;
  disabled: boolean;
  label: string;
  onPress: () => void;
  spinnerColor: string;
}) {
  return (
    <Pressable
      accessibilityLabel={label}
      accessibilityRole="button"
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.socialTile,
        {
          backgroundColor,
          borderColor,
          opacity: disabled ? 0.72 : pressed ? 0.88 : 1,
        },
      ]}
    >
      {busy ? <ActivityIndicator color={spinnerColor} size="small" /> : children}
    </Pressable>
  );
}

function isDismissedAuthError(error: unknown) {
  if (!(error instanceof Error)) {
    return false;
  }

  const message = error.message.toLowerCase();
  return (
    message.includes('popup') ||
    message.includes('user closed') ||
    message.includes('cancelled') ||
    message.includes('canceled') ||
    message.includes('rejected') ||
    message.includes('sign in cancelled')
  );
}

function getProviderName(provider: PryvSocialAuthOption) {
  switch (provider) {
    case 'google':
      return 'Google';
    case 'apple':
      return 'Apple';
    case 'facebook':
      return 'Facebook';
    case 'x':
      return 'X';
    case 'telegram':
      return 'Telegram';
    default:
      return 'that provider';
  }
}

export function AuthSheet({
  showScrim = true,
  allowDismiss = false,
  onDismiss,
}: AuthSheetProps) {
  const { colorScheme } = useTheme();
  const insets = useSafeAreaInsets();
  const { account, hasResolvedAuth, isLoading, isWalletAutoConnecting } = useAccount();
  const { connect, isConnecting } = useConnect();
  const scrollViewRef = useRef<ScrollView>(null);
  const emailInputRef = useRef<TextInput>(null);
  const codeInputRef = useRef<TextInput>(null);
  const [emailPanelState, setEmailPanelState] = useState<EmailPanelState>('closed');
  const [pendingMethod, setPendingMethod] = useState<PendingMethod>(null);
  const [authError, setAuthError] = useState<string | null>(null);
  const [emailAddress, setEmailAddress] = useState('');
  const [verificationCode, setVerificationCode] = useState('');
  const [emailError, setEmailError] = useState<string | null>(null);
  const [emailNotice, setEmailNotice] = useState<string | null>(null);
  const canvas = useThemeColor({}, 'canvas');
  const surface = useThemeColor({}, 'surface');
  const sheetScrim = useThemeColor({}, 'sheetScrim');
  const surfaceSecondary = useThemeColor({}, 'surfaceElevated');
  const surfaceTertiary = useThemeColor({}, 'surfaceSecondary');
  const border = useThemeColor({}, 'border');
  const borderStrong = useThemeColor({}, 'borderStrong');
  const text = useThemeColor({}, 'text');
  const subtext = useThemeColor({}, 'textSecondary');
  const muted = useThemeColor({}, 'mutedForeground');
  const brandBlue = useThemeColor({}, 'brandBlue');
  const destructive = useThemeColor({}, 'destructive');

  const showAuthProgress =
    isLoading || !hasResolvedAuth || isWalletAutoConnecting || Boolean(account);
  const isBusy = pendingMethod !== null || isConnecting || showAuthProgress;
  const normalizedEmail = emailAddress.trim();
  const hasSocialProviders = SOCIAL_AUTH_TILES.length > 0;

  const scrollEmailPanelIntoView = useCallback((animated = true) => {
    requestAnimationFrame(() => {
      scrollViewRef.current?.scrollToEnd({ animated });
    });
  }, []);

  useEffect(() => {
    if (emailPanelState === 'closed' || showAuthProgress) {
      return;
    }

    const timeoutId = setTimeout(() => {
      if (emailPanelState === 'verify') {
        codeInputRef.current?.focus();
      } else {
        emailInputRef.current?.focus();
      }
      scrollEmailPanelIntoView(false);
    }, 80);

    return () => clearTimeout(timeoutId);
  }, [emailPanelState, scrollEmailPanelIntoView, showAuthProgress]);

  useEffect(() => {
    if (emailPanelState === 'closed') {
      return;
    }

    const showEvent = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const keyboardListener = Keyboard.addListener(showEvent, () => {
      setTimeout(() => {
        scrollEmailPanelIntoView();
      }, Platform.OS === 'ios' ? 70 : 130);
    });

    return () => {
      keyboardListener.remove();
    };
  }, [emailPanelState, scrollEmailPanelIntoView]);

  const closeEmailPanel = () => {
    setEmailPanelState('closed');
    setVerificationCode('');
    setEmailError(null);
    setEmailNotice(null);
    setAuthError(null);
  };

  const resetEmailVerification = () => {
    setEmailPanelState('request');
    setVerificationCode('');
    setEmailError(null);
    setEmailNotice(null);
    setAuthError(null);
  };

  const handleSocialAuth = async (provider: PryvSocialAuthOption) => {
    if (isBusy) {
      return;
    }

    setPendingMethod(provider);
    setAuthError(null);
    setEmailError(null);
    setEmailNotice(null);

    try {
      const wallet = createAuthWallet();
      await wallet.connect({
        chain,
        client,
        strategy: provider,
      });

      const activeWallet = await connect(wallet);
      if (!activeWallet) {
        throw new Error('Unable to finalize sign-in. Please try again.');
      }
    } catch (error) {
      if (!isDismissedAuthError(error)) {
        setAuthError(
          getFriendlyThirdwebAuthErrorMessage(
            error,
            `Unable to continue with ${getProviderName(provider)}. Please try again.`
          )
        );
      }
    } finally {
      setPendingMethod(null);
    }
  };

  const handleSendEmailCode = async () => {
    if (isBusy) {
      return;
    }

    if (!isValidEmailAddress(normalizedEmail)) {
      setEmailError('Enter a valid email address to receive a sign-in code.');
      return;
    }

    setPendingMethod('email-send');
    setAuthError(null);
    setEmailError(null);
    setEmailNotice(null);

    try {
      await sendEmailCode(client, normalizedEmail);
      setEmailAddress(normalizedEmail);
      setVerificationCode('');
      setEmailPanelState('verify');
      setEmailNotice(`We sent a 6-digit code to ${normalizedEmail}.`);
    } catch (error) {
      setEmailError(
        getFriendlyThirdwebAuthErrorMessage(
          error,
          'Unable to send a verification code right now. Please try again.'
        )
      );
    } finally {
      setPendingMethod(null);
    }
  };

  const handleVerifyEmailCode = async () => {
    if (isBusy) {
      return;
    }

    const normalizedCode = verificationCode.trim();
    if (!isValidEmailAddress(normalizedEmail)) {
      setEmailPanelState('request');
      setEmailError('Enter a valid email address to continue.');
      return;
    }

    if (normalizedCode.length < EMAIL_CODE_LENGTH) {
      setEmailError('Enter the 6-digit verification code from your email.');
      return;
    }

    setPendingMethod('email-verify');
    setAuthError(null);
    setEmailError(null);

    try {
      const wallet = createAuthWallet();
      await wallet.connect({
        chain,
        client,
        strategy: 'email',
        email: normalizedEmail,
        verificationCode: normalizedCode,
      });

      const activeWallet = await connect(wallet);
      if (!activeWallet) {
        throw new Error('Unable to finalize sign-in. Please try again.');
      }
    } catch (error) {
      setEmailError(
        getFriendlyThirdwebAuthErrorMessage(
          error,
          'That code did not work. Check the email and try again.'
        )
      );
    } finally {
      setPendingMethod(null);
    }
  };

  const handleEmailPrimaryAction = () => {
    if (emailPanelState === 'verify') {
      void handleVerifyEmailCode();
      return;
    }
    void handleSendEmailCode();
  };

  return (
    <View
      pointerEvents="box-none"
      style={[
        styles.overlay,
        {
          backgroundColor: showScrim ? sheetScrim : canvas,
        },
      ]}
    >
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        keyboardVerticalOffset={Math.max(insets.bottom, 10)}
        style={styles.keyboardAvoidingView}
      >
        <Pressable
          style={styles.backdrop}
          disabled={!allowDismiss}
          onPress={() => {
            if (allowDismiss) {
              onDismiss?.();
            }
          }}
        >
          <Pressable
            onPress={(event) => event.stopPropagation()}
            style={[
              styles.sheet,
              {
                backgroundColor: surface,
                borderColor: border,
              },
            ]}
          >
            <ScrollView
              ref={scrollViewRef}
              automaticallyAdjustKeyboardInsets={Platform.OS === 'ios'}
              bounces={false}
              contentContainerStyle={[
                styles.sheetContent,
                {
                  paddingBottom: Math.max(insets.bottom + 28, 36),
                },
              ]}
              keyboardDismissMode={Platform.OS === 'ios' ? 'interactive' : 'on-drag'}
              keyboardShouldPersistTaps="handled"
              showsVerticalScrollIndicator={false}
            >
              <View style={styles.headerRow}>
                <Text style={[styles.title, { color: text }]}>Sign In</Text>
                {allowDismiss ? (
                  <Pressable
                    disabled={isBusy}
                    onPress={() => {
                      onDismiss?.();
                    }}
                    style={[
                      styles.closeButton,
                      { backgroundColor: surfaceSecondary, opacity: isBusy ? 0.55 : 1 },
                    ]}
                  >
                    <XIcon size={18} color={text} />
                  </Pressable>
                ) : (
                  <View style={styles.closeButtonPlaceholder} />
                )}
              </View>

              <PryvBrandBall size={84} glow={false} style={styles.brandBall} />

              {showAuthProgress ? (
                <View
                  style={[
                    styles.progressCard,
                    {
                      backgroundColor: surfaceSecondary,
                      borderColor: border,
                    },
                  ]}
                >
                  <ActivityIndicator color={brandBlue} size="small" />
                  <Text style={[styles.progressText, { color: subtext }]}>
                    Finishing sign-in...
                  </Text>
                </View>
              ) : (
                <View style={styles.authContent}>
                  {hasSocialProviders && emailPanelState === 'closed' ? (
                    <View style={styles.socialGrid}>
                      {SOCIAL_AUTH_TILES.map((tile) => (
                        <SocialAuthTile
                          key={tile.provider}
                          backgroundColor={surfaceSecondary}
                          borderColor={border}
                          busy={pendingMethod === tile.provider}
                          disabled={isBusy}
                          label={tile.label}
                          onPress={() => {
                            void handleSocialAuth(tile.provider);
                          }}
                          spinnerColor={brandBlue}
                        >
                          {tile.renderIcon(colorScheme === 'dark')}
                        </SocialAuthTile>
                      ))}
                    </View>
                  ) : null}

                  {emailPanelState === 'closed' ? (
                    <Pressable
                      accessibilityLabel="Continue with email"
                      accessibilityRole="button"
                      disabled={isBusy}
                      onPress={() => {
                        setEmailPanelState('request');
                        setEmailError(null);
                        setEmailNotice(null);
                        setAuthError(null);
                      }}
                      style={({ pressed }) => [
                        styles.emailEntryButton,
                        {
                          backgroundColor: surfaceSecondary,
                          borderColor: border,
                          opacity: isBusy ? 0.7 : pressed ? 0.88 : 1,
                        },
                      ]}
                    >
                      <Text style={[styles.emailEntryLabel, { color: muted }]}>Email Address</Text>
                      <Text style={[styles.emailEntryAction, { color: brandBlue }]}>Continue</Text>
                    </Pressable>
                  ) : (
                    <View
                      style={[
                        styles.emailPanel,
                        {
                          backgroundColor: surfaceSecondary,
                          borderColor: border,
                        },
                      ]}
                    >
                      <Text style={[styles.emailDescription, { color: subtext }]}>
                        {emailPanelState === 'verify'
                          ? `Enter the 6-digit code we sent to ${normalizedEmail}.`
                          : 'Enter your email to receive a sign-in code.'}
                      </Text>

                      {emailNotice ? (
                        <Text style={[styles.noticeText, { color: brandBlue }]}>{emailNotice}</Text>
                      ) : null}

                      <TextInput
                        ref={emailInputRef}
                        autoCapitalize="none"
                        autoComplete="email"
                        autoCorrect={false}
                        editable={!isBusy && emailPanelState !== 'verify'}
                        keyboardType="email-address"
                        onChangeText={setEmailAddress}
                        onFocus={() => {
                          scrollEmailPanelIntoView();
                        }}
                        onSubmitEditing={() => {
                          if (emailPanelState !== 'verify') {
                            void handleSendEmailCode();
                          }
                        }}
                        placeholder="Email Address"
                        placeholderTextColor={muted}
                        returnKeyType="send"
                        style={[
                          styles.input,
                          {
                            backgroundColor: surfaceTertiary,
                            borderColor: borderStrong,
                            color: text,
                            opacity: emailPanelState === 'verify' ? 0.7 : 1,
                          },
                        ]}
                        textContentType="emailAddress"
                        value={emailAddress}
                      />

                      {emailPanelState === 'verify' ? (
                        <TextInput
                          ref={codeInputRef}
                          autoCapitalize="none"
                          autoComplete="one-time-code"
                          autoCorrect={false}
                          editable={!isBusy}
                          keyboardType="number-pad"
                          maxLength={EMAIL_CODE_LENGTH}
                          onChangeText={(value) => {
                            setVerificationCode(value.replace(/\D/g, '').slice(0, EMAIL_CODE_LENGTH));
                          }}
                          onFocus={() => {
                            scrollEmailPanelIntoView();
                          }}
                          onSubmitEditing={() => {
                            void handleVerifyEmailCode();
                          }}
                          placeholder="Verification code"
                          placeholderTextColor={muted}
                          returnKeyType="done"
                          style={[
                            styles.input,
                            styles.codeInput,
                            {
                              backgroundColor: surfaceTertiary,
                              borderColor: borderStrong,
                              color: text,
                            },
                          ]}
                          textContentType="oneTimeCode"
                          value={verificationCode}
                        />
                      ) : null}

                      {emailError ? (
                        <Text style={[styles.errorText, { color: destructive }]}>{emailError}</Text>
                      ) : null}

                      <Pressable
                        accessibilityRole="button"
                        disabled={
                          isBusy ||
                          !isValidEmailAddress(normalizedEmail) ||
                          (emailPanelState === 'verify' &&
                            verificationCode.trim().length < EMAIL_CODE_LENGTH)
                        }
                        onPress={handleEmailPrimaryAction}
                        style={({ pressed }) => [
                          styles.primaryButton,
                          {
                            backgroundColor: brandBlue,
                            opacity:
                              isBusy ||
                              !isValidEmailAddress(normalizedEmail) ||
                              (emailPanelState === 'verify' &&
                                verificationCode.trim().length < EMAIL_CODE_LENGTH)
                                ? 0.5
                                : pressed
                                  ? 0.88
                                  : 1,
                          },
                        ]}
                      >
                        {pendingMethod === 'email-send' || pendingMethod === 'email-verify' ? (
                          <View style={styles.buttonBusyRow}>
                            <ActivityIndicator color="#FFFFFF" size="small" />
                            <Text style={styles.primaryButtonText}>
                              {pendingMethod === 'email-send' ? 'Sending code...' : 'Signing in...'}
                            </Text>
                          </View>
                        ) : (
                          <Text style={styles.primaryButtonText}>
                            {emailPanelState === 'verify' ? 'Sign In' : 'Send code'}
                          </Text>
                        )}
                      </Pressable>

                      {hasSocialProviders || emailPanelState === 'verify' ? (
                        <Pressable
                          accessibilityRole="button"
                          disabled={isBusy}
                          onPress={() => {
                            if (emailPanelState === 'verify') {
                              resetEmailVerification();
                              return;
                            }
                            closeEmailPanel();
                          }}
                          style={({ pressed }) => [
                            styles.secondaryButton,
                            {
                              opacity: isBusy ? 0.5 : pressed ? 0.8 : 1,
                            },
                          ]}
                        >
                          <Text style={[styles.secondaryButtonText, { color: subtext }]}>
                            {emailPanelState === 'verify'
                              ? 'Use a different email'
                              : hasSocialProviders
                                ? 'Back'
                                : ''}
                          </Text>
                        </Pressable>
                      ) : null}
                    </View>
                  )}

                  {authError ? (
                    <Text style={[styles.errorText, { color: destructive }]}>{authError}</Text>
                  ) : null}
                </View>
              )}

              <View style={styles.footerLockRow}>
                <LockIcon size={14} color={brandBlue} />
                <Text style={[styles.footerText, { color: subtext }]}>
                  By connecting, you agree to the Pryv Terms of Service and Privacy Policy.
                </Text>
              </View>
            </ScrollView>
          </Pressable>
        </Pressable>
      </KeyboardAvoidingView>
    </View>
  );
}

const styles = StyleSheet.create({
  overlay: {
    ...StyleSheet.absoluteFillObject,
  },
  keyboardAvoidingView: {
    flex: 1,
    justifyContent: 'flex-end',
  },
  backdrop: {
    flex: 1,
    justifyContent: 'flex-end',
  },
  sheet: {
    maxHeight: '92%',
    borderTopLeftRadius: 30,
    borderTopRightRadius: 30,
    borderWidth: 1,
    overflow: 'hidden',
  },
  sheetContent: {
    gap: 16,
    paddingHorizontal: 16,
    paddingTop: 18,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  title: {
    fontSize: 18,
    fontWeight: '700',
    letterSpacing: -0.6,
  },
  closeButton: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
  },
  closeButtonPlaceholder: {
    width: 34,
    height: 34,
  },
  brandBall: {
    alignSelf: 'center',
    marginTop: 6,
    marginBottom: 4,
  },
  progressCard: {
    borderRadius: 22,
    borderWidth: 1,
    paddingHorizontal: 18,
    paddingVertical: 20,
    gap: 12,
    alignItems: 'center',
  },
  progressText: {
    fontSize: 13,
    lineHeight: 18,
    textAlign: 'center',
  },
  authContent: {
    gap: 14,
  },
  socialGrid: {
    flexDirection: 'row',
    gap: 8,
  },
  socialTile: {
    flex: 1,
    height: 66,
    borderRadius: 14,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  xBadge: {
    width: 24,
    height: 24,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#000000',
  },
  xBadgeDark: {
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.15)',
  },
  emailEntryButton: {
    minHeight: 66,
    borderRadius: 24,
    borderWidth: 1,
    paddingHorizontal: 16,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  emailEntryLabel: {
    fontSize: 16,
    lineHeight: 22,
    fontWeight: '500',
    letterSpacing: -0.2,
  },
  emailEntryAction: {
    fontSize: 15,
    lineHeight: 20,
    fontWeight: '700',
  },
  emailPanel: {
    borderRadius: 24,
    borderWidth: 1,
    padding: 16,
    gap: 12,
  },
  emailDescription: {
    fontSize: 14,
    lineHeight: 22,
  },
  noticeText: {
    fontSize: 14,
    lineHeight: 20,
    fontWeight: '600',
  },
  input: {
    minHeight: 56,
    borderRadius: 18,
    borderWidth: 1,
    paddingHorizontal: 16,
    fontSize: 16,
    lineHeight: 20,
  },
  codeInput: {
    letterSpacing: 3,
  },
  errorText: {
    fontSize: 14,
    lineHeight: 20,
  },
  primaryButton: {
    minHeight: 48,
    borderRadius: 18,
    paddingHorizontal: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryButtonText: {
    color: '#FFFFFF',
    fontSize: 16,
    lineHeight: 20,
    fontWeight: '700',
  },
  buttonBusyRow: {
    flexDirection: 'row',
    gap: 10,
    alignItems: 'center',
  },
  secondaryButton: {
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  secondaryButtonText: {
    fontSize: 14,
    lineHeight: 18,
    fontWeight: '700',
  },
  footerLockRow: {
    flexDirection: 'row',
    gap: 8,
    alignItems: 'flex-start',
  },
  footerText: {
    flex: 1,
    fontSize: 12,
    lineHeight: 18,
  },
});
