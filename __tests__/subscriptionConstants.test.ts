import {
  STRIPE_PORTAL_RETURN_URL,
  getExistingSubscriptionMessage,
  isAppleIapSandboxForcePurchaseFlowEnabled,
  isExistingSubscriptionErrorMessage,
  normalizeAppleEnvironment,
  resolveAppleEnvironment,
  resolveSubscriptionApiTarget,
  resolveSubscriptionPurchasePlatform,
} from '@/subscriptions/constants';

describe('subscription purchase platform', () => {
  it('returns to the app after billing management unless a URL is configured', () => {
    expect(STRIPE_PORTAL_RETURN_URL).toBe(
      process.env.EXPO_PUBLIC_STRIPE_PORTAL_RETURN_URL || 'pryvapp://manage'
    );
  });

  it('prefers Apple IAP on iOS when Apple billing is enabled', () => {
    expect(
      resolveSubscriptionPurchasePlatform({
        appleIapEnabled: true,
        platformOs: 'ios',
        stripeCheckoutEnabled: true,
      })
    ).toBe('apple');
  });

  it('does not fall back to Stripe checkout on iOS when Apple billing is disabled', () => {
    expect(
      resolveSubscriptionPurchasePlatform({
        appleIapEnabled: false,
        platformOs: 'ios',
        stripeCheckoutEnabled: true,
      })
    ).toBe('none');
  });

  it('uses Stripe checkout on non-iOS platforms when enabled', () => {
    expect(
      resolveSubscriptionPurchasePlatform({
        appleIapEnabled: true,
        platformOs: 'android',
        stripeCheckoutEnabled: true,
      })
    ).toBe('stripe');
  });

  it('disables checkout entirely on non-iOS platforms when Stripe checkout is off', () => {
    expect(
      resolveSubscriptionPurchasePlatform({
        appleIapEnabled: true,
        platformOs: 'android',
        stripeCheckoutEnabled: false,
      })
    ).toBe('none');
  });

  it('normalizes the subscription API target and flags missing values', () => {
    expect(resolveSubscriptionApiTarget('')).toEqual({
      baseUrl: '',
      host: null,
      target: '(missing)',
      isMissing: true,
      isLoopback: false,
    });

    expect(resolveSubscriptionApiTarget('https://api.example.com/')).toEqual({
      baseUrl: 'https://api.example.com',
      host: 'api.example.com',
      target: 'api.example.com',
      isMissing: false,
      isLoopback: false,
    });
  });

  it('flags loopback and local network subscription API targets', () => {
    expect(resolveSubscriptionApiTarget('http://127.0.0.1:5002')).toMatchObject({
      host: '127.0.0.1',
      target: '127.0.0.1',
      isMissing: false,
      isLoopback: true,
    });

    expect(resolveSubscriptionApiTarget('http://dev-backend.local:5002')).toMatchObject({
      host: 'dev-backend.local',
      target: 'dev-backend.local',
      isMissing: false,
      isLoopback: true,
    });
  });

  it('normalizes explicit Apple IAP environment overrides', () => {
    expect(normalizeAppleEnvironment('sandbox')).toBe('Sandbox');
    expect(normalizeAppleEnvironment(' Production ')).toBe('Production');
    expect(normalizeAppleEnvironment('testflight')).toBeNull();
  });

  it('prefers explicit Apple IAP environment overrides over the safe fallback', () => {
    expect(resolveAppleEnvironment('Sandbox')).toBe('Sandbox');
    expect(resolveAppleEnvironment('Production')).toBe('Production');
    expect(resolveAppleEnvironment(undefined)).toBe('Sandbox');
  });

  it('only enables forced Apple purchase flow in Sandbox debug builds', () => {
    expect(isAppleIapSandboxForcePurchaseFlowEnabled('true', 'Sandbox')).toBe(true);
    expect(isAppleIapSandboxForcePurchaseFlowEnabled('true', 'Production')).toBe(false);
    expect(isAppleIapSandboxForcePurchaseFlowEnabled('false', 'Sandbox')).toBe(false);
  });

  it('builds provider-aware existing subscription messages', () => {
    expect(getExistingSubscriptionMessage('apple')).toContain('active Apple subscription');
    expect(getExistingSubscriptionMessage('stripe')).toContain('active Stripe subscription');
    expect(getExistingSubscriptionMessage('unknown')).toContain('active subscription');
  });

  it('recognizes duplicate-subscription errors', () => {
    expect(
      isExistingSubscriptionErrorMessage(
        'This account already has an active Stripe subscription. Use Stripe billing management instead of purchasing again.'
      )
    ).toBe(true);
    expect(isExistingSubscriptionErrorMessage('Network request failed')).toBe(false);
  });

  it('derives the default Apple IAP environment from EXPO_PUBLIC_APPLE_IAP_ENVIRONMENT', () => {
    const originalEnv = process.env.EXPO_PUBLIC_APPLE_IAP_ENVIRONMENT;

    try {
      process.env.EXPO_PUBLIC_APPLE_IAP_ENVIRONMENT = 'Production';
      jest.resetModules();

      jest.isolateModules(() => {
        const constants = require('@/subscriptions/constants');
        expect(constants.DEFAULT_APPLE_ENVIRONMENT).toBe('Production');
      });

      process.env.EXPO_PUBLIC_APPLE_IAP_ENVIRONMENT = 'Sandbox';
      jest.resetModules();

      jest.isolateModules(() => {
        const constants = require('@/subscriptions/constants');
        expect(constants.DEFAULT_APPLE_ENVIRONMENT).toBe('Sandbox');
        expect(constants.APPLE_IAP_ENVIRONMENT_IS_EXPLICIT).toBe(true);
      });

      delete process.env.EXPO_PUBLIC_APPLE_IAP_ENVIRONMENT;
      jest.resetModules();

      jest.isolateModules(() => {
        const constants = require('@/subscriptions/constants');
        expect(constants.DEFAULT_APPLE_ENVIRONMENT).toBe('Sandbox');
        expect(constants.APPLE_IAP_ENVIRONMENT_IS_EXPLICIT).toBe(false);
      });
    } finally {
      if (originalEnv === undefined) {
        delete process.env.EXPO_PUBLIC_APPLE_IAP_ENVIRONMENT;
      } else {
        process.env.EXPO_PUBLIC_APPLE_IAP_ENVIRONMENT = originalEnv;
      }
      jest.resetModules();
    }
  });
});
