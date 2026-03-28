import {
  getFriendlyThirdwebAuthErrorMessage,
  isValidEmailAddress,
  sendEmailCode,
} from '@/lib/thirdwebAuth';

describe('thirdweb auth helpers', () => {
  let originalFetch: typeof global.fetch | undefined;

  beforeEach(() => {
    originalFetch = global.fetch;
    jest.clearAllMocks();
  });

  afterEach(() => {
    if (originalFetch) {
      global.fetch = originalFetch;
    } else {
      delete (global as { fetch?: typeof global.fetch }).fetch;
    }
  });

  it('validates email addresses after trimming whitespace', () => {
    expect(isValidEmailAddress(' person@example.com ')).toBe(true);
    expect(isValidEmailAddress('person@example')).toBe(false);
    expect(isValidEmailAddress('')).toBe(false);
  });

  it('rejects invalid emails before attempting to send a code', async () => {
    const fetchSpy = jest.fn();
    global.fetch = fetchSpy as typeof global.fetch;

    await expect(sendEmailCode({ clientId: 'client-123' }, 'not-an-email')).rejects.toThrow(
      'Enter a valid email address to receive a sign-in code.'
    );

    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('maps unauthorized bundle responses into actionable guidance', async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: false,
      status: 401,
      text: jest
        .fn()
        .mockResolvedValue(JSON.stringify({ message: 'Unauthorized Bundle ID: com.pryv.xyz' })),
    }) as typeof global.fetch;

    await expect(
      sendEmailCode({ clientId: 'client-123' }, 'person@example.com')
    ).rejects.toThrow(
      'Thirdweb sign-in is blocked for bundle ID com.pryv.xyz. Add it to the allowed bundle IDs for this client and try again.'
    );
  });

  it('maps network failures into connection guidance', async () => {
    global.fetch = jest
      .fn()
      .mockRejectedValue(new Error('Network request failed')) as typeof global.fetch;

    await expect(
      sendEmailCode({ clientId: 'client-123' }, 'person@example.com')
    ).rejects.toThrow('Cannot reach Thirdweb right now. Check your internet connection and try again.');
  });

  it('maps verification code failures into a user-friendly message', () => {
    expect(
      getFriendlyThirdwebAuthErrorMessage(new Error('Failed to verify verification code'))
    ).toBe('That code did not work. Check the email and try again.');
  });
});
