/**
 * Account Deletion Service
 * Provides typed helpers for calling DELETE /account with hashed user IDs.
 */

import { buildTeeEnclaveUrl } from '@/constants/api';
import { buildAuthMessage, buildWalletAuthHeaders, isValidUserHash } from '@/utils/api';

const ACCOUNT_ENDPOINT = '/account';

/**
 * Request payload for account deletion.
 */
export interface DeleteAccountRequest {
  walletAddress: string;
  authMessage: string;
  signature: string;
  userId: string;
  confirm?: string;
}

/**
 * Successful response from the account deletion endpoint.
 */
export interface DeleteAccountResponse {
  success: boolean;
  message: string;
  deleted: {
    chats: number;
    chat_history: boolean;
    subscription: boolean;
    user: boolean;
  };
  errors?: string[];
}

/**
 * Error response schema returned by the API.
 */
export interface DeleteAccountError {
  error: string;
  details?: string;
  hint?: string;
}

interface DeleteUserAccountOptions {
  walletAddress?: string;
  signMessage?: (message: string) => Promise<string>;
  requireConfirmation?: boolean;
  confirmationToken?: string;
  signal?: AbortSignal;
}

/**
 * Calls DELETE /account to remove all user data from the Pryv TEE enclave.
 *
 * @param userId - 64-character hashed user identifier returned by /user-hash
 * @param options - Flags for confirmation and request control
 */
export async function deleteUserAccount(
  userId: string,
  options: DeleteUserAccountOptions = {}
): Promise<DeleteAccountResponse> {
  if (!userId) {
    throw new Error('Missing user ID. Please sign in again.');
  }

  if (!isValidUserHash(userId)) {
    throw new Error('Invalid user ID. Please sign in again.');
  }

  const url = buildTeeEnclaveUrl(ACCOUNT_ENDPOINT);
  if (!url) {
    throw new Error('TEE enclave URL is not configured (EXPO_PUBLIC_TEE_ENCLAVE_URL).');
  }

  const {
    walletAddress,
    signMessage,
    requireConfirmation = true,
    confirmationToken = 'DELETE',
    signal,
  } = options;
  const resolvedWalletAddress = walletAddress?.trim();
  if (!resolvedWalletAddress) {
    throw new Error('Wallet address is required for account deletion.');
  }
  if (!signMessage) {
    throw new Error('Wallet signing is required for account deletion.');
  }

  const authMessage = buildAuthMessage('account_delete');
  const signature = await signMessage(authMessage);

  const body: DeleteAccountRequest = {
    walletAddress: resolvedWalletAddress,
    authMessage,
    signature,
    userId,
  };

  if (requireConfirmation) {
    body.confirm = confirmationToken;
  }

  const response = await fetch(url, {
    method: 'DELETE',
    headers: {
      'Content-Type': 'application/json',
      ...(buildWalletAuthHeaders(
        resolvedWalletAddress,
        authMessage,
        signature
      ) as Record<string, string>),
    },
    body: JSON.stringify(body),
    signal,
  });

  const rawPayload = await response.text();
  let payload: DeleteAccountResponse | DeleteAccountError | null = null;

  if (rawPayload) {
    try {
      payload = JSON.parse(rawPayload);
    } catch {
      // Fallback to plain-text error when backend does not return JSON.
      if (!response.ok) {
        throw new Error(`Failed to delete account (${response.status}).`);
      }
      throw new Error('Unexpected response from server.');
    }
  }

  if (!response.ok) {
    const errorPayload = payload as DeleteAccountError | null;
    const message =
      errorPayload?.error ||
      errorPayload?.details ||
      `Failed to delete account (HTTP ${response.status}).`;
    throw new Error(message);
  }

  if (!payload) {
    throw new Error('Empty response from account deletion endpoint.');
  }

  return payload as DeleteAccountResponse;
}

/**
 * Maps low-level errors to user-friendly strings for UI alerts.
 */
export function handleDeleteAccountError(error: unknown): string {
  if (error instanceof Error) {
    const message = error.message.toLowerCase();

    if (message.includes('network')) {
      return 'Network error. Please check your internet connection and try again.';
    }

    if (message.includes('invalid user id') || message.includes('missing user id')) {
      return 'We could not verify your account. Please sign out and sign back in.';
    }

    if (message.includes('server') || message.includes('500')) {
      return 'Server error. Please try again later or contact support.';
    }

    if (message.includes('cancelled') || message.includes('canceled')) {
      return 'Account deletion was cancelled.';
    }

    return error.message;
  }

  return 'An unexpected error occurred. Please try again.';
}
