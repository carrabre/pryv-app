import { shouldPreferAsyncPrompt } from '@/utils/chatRequestPolicy';

describe('shouldPreferAsyncPrompt', () => {
  it('keeps active development sends in streaming mode when not pointed at a public Pryv backend', () => {
    expect(
      shouldPreferAsyncPrompt({
        appState: 'active',
        isDev: true,
        platformOs: 'ios',
        teeEnclaveUrl: 'http://localhost:8787',
      })
    ).toBe(false);

    expect(
      shouldPreferAsyncPrompt({
        appState: 'active',
        isDev: true,
        platformOs: 'android',
        teeEnclaveUrl: 'http://192.168.1.44:8787',
      })
    ).toBe(false);
  });

  it('uses async-first sends in production foreground sessions', () => {
    expect(
      shouldPreferAsyncPrompt({
        appState: 'active',
        isDev: false,
        platformOs: 'ios',
        teeEnclaveUrl: 'https://api.pryv.ai',
      })
    ).toBe(true);

    expect(
      shouldPreferAsyncPrompt({
        appState: 'active',
        isDev: true,
        platformOs: 'ios',
        teeEnclaveUrl: 'https://api.pryv.ai',
      })
    ).toBe(true);

    expect(
      shouldPreferAsyncPrompt({
        appState: 'active',
        isDev: true,
        platformOs: 'ios',
        teeEnclaveUrl: 'https://dev.pryv.ai',
      })
    ).toBe(true);
  });

  it('forces async whenever the app is not active', () => {
    expect(
      shouldPreferAsyncPrompt({
        appState: 'background',
        isDev: true,
        platformOs: 'android',
      })
    ).toBe(true);

    expect(
      shouldPreferAsyncPrompt({
        appState: 'inactive',
        isDev: false,
        platformOs: 'ios',
      })
    ).toBe(true);
  });
});
