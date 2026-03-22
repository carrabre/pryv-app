import { shouldPreferAsyncPrompt } from '@/utils/chatRequestPolicy';

describe('shouldPreferAsyncPrompt', () => {
  it('keeps foreground requests on the streaming path while active', () => {
    expect(
      shouldPreferAsyncPrompt({
        appState: 'active',
        isDev: false,
        platformOs: 'ios',
      })
    ).toBe(false);
  });

  it('keeps streaming on active non-iOS builds and development', () => {
    expect(
      shouldPreferAsyncPrompt({
        appState: 'active',
        isDev: true,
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
