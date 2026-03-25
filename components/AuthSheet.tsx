import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { ConnectEmbed } from 'thirdweb/react';
import { client, wallets } from '@/lib/thirdweb';
import { useThemeColor } from '@/hooks/useThemeColor';
import { useAccount } from '@/providers/AccountProvider';
import { useTheme } from '@/providers/ThemeProvider';
import { LockIcon, XIcon } from '@/components/icons';
import { PryvBrandBall } from '@/components/chat/PryvBrandBall';

interface AuthSheetProps {
  showScrim?: boolean;
  allowDismiss?: boolean;
  onDismiss?: () => void;
}

export function AuthSheet({
  showScrim = true,
  allowDismiss = false,
  onDismiss,
}: AuthSheetProps) {
  const { colorScheme } = useTheme();
  const { account, hasResolvedAuth, isLoading, isWalletAutoConnecting } = useAccount();
  const background = useThemeColor({ light: '#101113', dark: '#101113' }, 'background');
  const sheetScrim = useThemeColor({}, 'sheetScrim');
  const surfaceSecondary = useThemeColor({ light: '#1C1D21', dark: '#1C1D21' }, 'surfaceSecondary');
  const border = useThemeColor({ light: '#2E3138', dark: '#2E3138' }, 'borderStrong');
  const text = useThemeColor({ light: '#FFFFFF', dark: '#FFFFFF' }, 'text');
  const subtext = useThemeColor({ light: '#A8ADB7', dark: '#A8ADB7' }, 'subtext');
  const brandBlue = useThemeColor({}, 'brandBlue');

  const showAuthProgress =
    isLoading || !hasResolvedAuth || isWalletAutoConnecting || Boolean(account);

  return (
    <View
      pointerEvents="box-none"
      style={[
        styles.overlay,
        {
          backgroundColor: showScrim ? sheetScrim : background,
        },
      ]}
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
              backgroundColor: background,
              borderColor: border,
            },
          ]}
        >
          <View style={styles.headerRow}>
            <Text style={[styles.title, { color: text }]}>Sign In</Text>
            {allowDismiss ? (
              <Pressable
                onPress={() => {
                  onDismiss?.();
                }}
                style={[styles.closeButton, { backgroundColor: surfaceSecondary }]}
              >
                <XIcon size={18} color={text} />
              </Pressable>
            ) : (
              <View style={styles.closeButtonPlaceholder} />
            )}
          </View>

          <PryvBrandBall size={84} style={styles.brandBall} />

          {showAuthProgress ? (
            <Text style={[styles.progressText, { color: subtext }]}>Finishing sign-in...</Text>
          ) : null}

          {!account ? (
            <View style={[styles.embedWrap, { borderColor: border, backgroundColor: surfaceSecondary }]}>
              <ConnectEmbed
                autoConnect={false}
                client={client}
                theme={colorScheme}
                wallets={wallets}
                showThirdwebBranding={false}
              />
            </View>
          ) : null}

          <View style={styles.footerLockRow}>
            <LockIcon size={14} color={brandBlue} />
            <Text style={[styles.footerText, { color: subtext }]}>
              By connecting, you agree to the Pryv Terms of Service and Privacy Policy.
            </Text>
          </View>
        </Pressable>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  overlay: {
    ...StyleSheet.absoluteFillObject,
    justifyContent: 'flex-end',
  },
  backdrop: {
    flex: 1,
    justifyContent: 'flex-end',
  },
  sheet: {
    borderTopLeftRadius: 30,
    borderTopRightRadius: 30,
    borderWidth: 1,
    paddingHorizontal: 16,
    paddingTop: 18,
    paddingBottom: 24,
    gap: 16,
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
  progressText: {
    fontSize: 13,
    lineHeight: 18,
    textAlign: 'center',
  },
  embedWrap: {
    minHeight: 240,
    borderRadius: 22,
    borderWidth: 1,
    padding: 10,
    overflow: 'hidden',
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
