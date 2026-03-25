import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { ConnectEmbed } from 'thirdweb/react';
import { client, wallets } from '@/lib/thirdweb';
import { useThemeColor } from '@/hooks/useThemeColor';
import { useAccount } from '@/providers/AccountProvider';
import { useTheme } from '@/providers/ThemeProvider';
import { LockIcon } from '@/components/icons';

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
  const background = useThemeColor({}, 'background');
  const sheetScrim = useThemeColor({}, 'sheetScrim');
  const surfaceSecondary = useThemeColor({}, 'surfaceSecondary');
  const border = useThemeColor({}, 'borderStrong');
  const text = useThemeColor({}, 'text');
  const subtext = useThemeColor({}, 'subtext');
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
          <View style={[styles.hero, { backgroundColor: surfaceSecondary }]}>
            <LockIcon size={34} color={brandBlue} />
          </View>

          <Text style={[styles.title, { color: text }]}>Sign In</Text>

          {showAuthProgress ? (
            <Text style={[styles.progressText, { color: subtext }]}>Finishing sign-in...</Text>
          ) : null}

          {!account ? (
            <View style={styles.embedWrap}>
              <ConnectEmbed
                autoConnect={false}
                client={client}
                theme={colorScheme}
                wallets={wallets}
                showThirdwebBranding={false}
              />
            </View>
          ) : null}

          <Text style={[styles.footerText, { color: subtext }]}>
            By connecting, you agree to the Pryv Terms of Service and Privacy Policy.
          </Text>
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
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    borderWidth: 1,
    paddingHorizontal: 16,
    paddingTop: 22,
    paddingBottom: 20,
    gap: 14,
  },
  hero: {
    width: 96,
    height: 96,
    borderRadius: 48,
    alignItems: 'center',
    justifyContent: 'center',
    alignSelf: 'center',
    marginBottom: 4,
  },
  title: {
    fontSize: 16,
    fontWeight: '700',
    letterSpacing: -0.4,
  },
  progressText: {
    fontSize: 13,
    lineHeight: 18,
  },
  embedWrap: {
    minHeight: 220,
  },
  footerText: {
    fontSize: 12,
    lineHeight: 18,
    textAlign: 'center',
  },
});
