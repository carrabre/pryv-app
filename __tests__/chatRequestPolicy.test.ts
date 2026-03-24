import { shouldPreferAsyncPrompt } from '@/utils/chatRequestPolicy';

describe('shouldPreferAsyncPrompt', () => {
  it('keeps active foreground sends in streaming mode', () => {
    expect(
      shouldPreferAsyncPrompt({
        appState: 'active',
        isDev: false,
        platformOs: 'ios',
      })
    ).toBe(false);

    expect(
      shouldPreferAsyncPrompt({
        appState: 'active',
        isDev: false,
        platformOs: 'android',
      })
    ).toBe(false);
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
