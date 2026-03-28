import React, { useEffect, useRef, useState } from 'react';
import { View, Text, TouchableOpacity, StyleSheet, Alert, ActivityIndicator } from 'react-native';

import {
  DeleteAccountResponse,
  deleteUserAccount,
  handleDeleteAccountError,
} from '@/services/accountDeletion';
import { useThemeColor } from '@/hooks/useThemeColor';
import { hapticLight } from '@/utils/haptics';

interface DeleteAccountButtonProps {
  userId?: string | null;
  walletAddress?: string | null;
  signMessage?: (message: string) => Promise<string>;
  onAccountDeleted?: (result: DeleteAccountResponse) => void | Promise<void>;
  disabled?: boolean;
}

export const DeleteAccountButton: React.FC<DeleteAccountButtonProps> = ({
  userId,
  walletAddress,
  signMessage,
  onAccountDeleted,
  disabled = false,
}) => {
  const [isDeleting, setIsDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const isMountedRef = useRef(true);

  useEffect(() => {
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  const destructive = useThemeColor({}, 'destructive');
  const destructiveForeground = useThemeColor({}, 'destructiveForeground');
  const subtext = useThemeColor({}, 'subtext');

  const confirmDelete = () => {
    hapticLight();
    if (!userId) {
      Alert.alert(
        'Missing Account',
        'We could not find your account ID. Please sign out and sign back in.'
      );
      return;
    }
    if (!walletAddress || !signMessage) {
      Alert.alert(
        'Authentication Required',
        'Reconnect your account to authorize account deletion.'
      );
      return;
    }

    Alert.alert(
      '⚠️ Delete Account',
      'This will permanently remove your Pryv account, subscription, chat history, and all cached data. This action cannot be undone.\n\nAre you absolutely sure?',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete Forever',
          style: 'destructive',
          onPress: handleDelete,
        },
      ],
      { cancelable: true }
    );
  };

  const handleDelete = async () => {
    const resolvedWalletAddress = walletAddress?.trim();
    if (!userId || !resolvedWalletAddress || !signMessage) {
      return;
    }

    setIsDeleting(true);
    setError(null);

    try {
      const result = await deleteUserAccount(userId, {
        walletAddress: resolvedWalletAddress,
        signMessage,
        requireConfirmation: true,
      });

      if (!result.success) {
        const partialMessage =
          result.errors?.join('\n') || 'Some data may not have been deleted.';
        setError(partialMessage);
        Alert.alert(
          '⚠️ Partial Deletion',
          `${partialMessage}\n\nPlease contact support if this persists.`
        );
        return;
      }

      let signOutMessage =
        'You have been securely signed out. Please sign back in to continue using Pryv.';

      if (onAccountDeleted) {
        try {
          await Promise.resolve(onAccountDeleted(result));
        } catch (callbackError) {
          console.warn('[DeleteAccountButton] onAccountDeleted handler threw:', callbackError);
          signOutMessage =
            'Your data was deleted, but we could not sign you out automatically. Please close and reopen the app to finish.';
        }
      } else {
        console.warn(
          '[DeleteAccountButton] No onAccountDeleted handler provided. User will remain signed in after deletion.'
        );
        signOutMessage = 'Please sign out to complete the deletion process.';
      }

      const successBody = [formatDeletionSummary(result), signOutMessage].filter(Boolean).join('\n\n');

      Alert.alert('✅ Account Deleted', successBody, [{ text: 'OK', style: 'default' }], {
        cancelable: false,
      });
    } catch (err) {
      const message = handleDeleteAccountError(err);
      setError(message);
      Alert.alert('❌ Deletion Failed', message);
    } finally {
      if (isMountedRef.current) {
        setIsDeleting(false);
      }
    }
  };

  const isButtonDisabled = disabled || isDeleting || !userId || !walletAddress || !signMessage;

  return (
    <View style={styles.container}>
      <TouchableOpacity
        style={[
          styles.button,
          { backgroundColor: destructive, opacity: isButtonDisabled ? 0.6 : 1 },
        ]}
        onPress={confirmDelete}
        disabled={isButtonDisabled}
        accessibilityLabel="Delete my Pryv account"
      >
        {isDeleting ? (
          <ActivityIndicator color={destructiveForeground} />
        ) : (
          <Text style={[styles.buttonText, { color: destructiveForeground }]}>
            Delete My Account
          </Text>
        )}
      </TouchableOpacity>

      {error ? <Text style={[styles.errorText, { color: destructive }]}>{error}</Text> : null}

      <Text style={[styles.warningText, { color: subtext }]}>
        ⚠️ This action is permanent and cannot be undone.
      </Text>
    </View>
  );
};

const formatDeletionSummary = (result: DeleteAccountResponse): string => {
  return (
    `Your account has been permanently deleted.\n\n` +
    `Summary:\n` +
    `• ${result.deleted.chats} chats removed\n` +
    `• Chat history: ${result.deleted.chat_history ? 'Deleted' : 'Not found'}\n` +
    `• Subscription: ${result.deleted.subscription ? 'Removed' : 'Not found'}\n` +
    `• Profile: ${result.deleted.user ? 'Deleted' : 'Not found'}`
  );
};

const styles = StyleSheet.create({
  container: {
    gap: 8,
  },
  button: {
    paddingVertical: 14,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  buttonText: {
    fontSize: 16,
    fontWeight: '600',
  },
  errorText: {
    fontSize: 14,
  },
  warningText: {
    fontSize: 12,
    textAlign: 'center',
    fontStyle: 'italic',
  },
});
