import { isClerkAPIResponseError } from '@clerk/clerk-js/headless';
import * as Linking from 'expo-linking';
import * as WebBrowser from 'expo-web-browser';
import { Platform } from 'react-native';
import { clerk, loadClerk } from './clerk';

export type SocialProvider = 'google' | 'apple';

// Allowlisted in the Clerk instance (docs/CONFIGURATION.md, Sign-in).
const NATIVE_REDIRECT_URL = `${process.env.EXPO_PUBLIC_APP_SCHEME || 'pryvapp'}://sso-callback`;

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export const isValidEmailAddress = (email: string) => EMAIL_REGEX.test(email.trim());

export function signInErrorMessage(error: unknown, fallback: string) {
  if (isClerkAPIResponseError(error)) {
    const first = error.errors[0];
    if (first?.code === 'form_code_incorrect') return 'That code did not work. Check the email and try again.';
    if (first?.code === 'verification_expired') return 'That code expired. Request a new one.';
    if (error.status === 429) return 'Too many sign-in attempts. Wait a moment and try again.';
    return first?.longMessage || first?.message || fallback;
  }
  const message = error instanceof Error ? error.message : '';
  if (/network|failed to fetch|offline|load failed|timed? ?out/i.test(message)) {
    return 'Cannot reach the sign-in service. Check your internet connection and try again.';
  }
  return fallback;
}

function currentClient() {
  if (!clerk.client) throw new Error('The sign-in service did not load. Check your internet connection and try again.');
  return clerk.client;
}

async function activate(sessionId: string | null) {
  if (!sessionId) throw new Error('Unable to finish sign-in.');
  await clerk.setActive({ session: sessionId });
}

/** Returns false if the user closed the browser sheet. */
export async function signInWithProvider(provider: SocialProvider): Promise<boolean> {
  await loadClerk();
  const { signIn, signUp } = currentClient();
  const redirectUrl = Platform.OS === 'web' ? Linking.createURL('/sso-callback') : NATIVE_REDIRECT_URL;
  await signIn.create({ strategy: `oauth_${provider}`, redirectUrl });
  const url = signIn.firstFactorVerification.externalVerificationRedirectURL;
  if (!url) throw new Error('Unable to start sign-in.');
  const result = await WebBrowser.openAuthSessionAsync(url.toString(), redirectUrl);
  if (result.type !== 'success') return false;
  await signIn.reload({ rotatingTokenNonce: new URL(result.url).searchParams.get('rotating_token_nonce') ?? '' });
  if (signIn.firstFactorVerification.status === 'transferable') {
    await signUp.create({ transfer: true }); // first sign-in with this provider account
    await activate(signUp.createdSessionId);
  } else {
    await activate(signIn.createdSessionId);
  }
  return true;
}

export type EmailCodeAttempt = { verify: (code: string) => Promise<void> };

/** Emails a code. An address Clerk does not know yet gets an account once its code is verified. */
export async function sendEmailCode(email: string): Promise<EmailCodeAttempt> {
  await loadClerk();
  const { signIn, signUp } = currentClient();
  const emailAddress = email.trim();
  try {
    await signIn.create({ identifier: emailAddress });
  } catch (error) {
    if (!isClerkAPIResponseError(error) || error.errors[0]?.code !== 'form_identifier_not_found') throw error;
    await signUp.create({ emailAddress });
    await signUp.prepareEmailAddressVerification({ strategy: 'email_code' });
    return {
      verify: async (code) => {
        const result = await signUp.attemptEmailAddressVerification({ code });
        await activate(result.createdSessionId);
      },
    };
  }
  const factor = signIn.supportedFirstFactors?.find((candidate) => candidate.strategy === 'email_code');
  if (!factor || !('emailAddressId' in factor)) throw new Error('This account does not use email codes. Continue with Google or Apple.');
  await signIn.prepareFirstFactor({ strategy: 'email_code', emailAddressId: factor.emailAddressId });
  return {
    verify: async (code) => {
      const result = await signIn.attemptFirstFactor({ strategy: 'email_code', code });
      await activate(result.createdSessionId);
    },
  };
}
