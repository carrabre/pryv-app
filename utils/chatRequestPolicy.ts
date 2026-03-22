export type PromptAppState = 'active' | 'background' | 'inactive' | string;

export interface PromptAsyncPreferenceOptions {
  appState: PromptAppState;
  isDev: boolean;
  platformOs: string;
}

export function shouldPreferAsyncPrompt({
  appState,
  isDev,
  platformOs,
}: PromptAsyncPreferenceOptions): boolean {
  if (appState !== 'active') {
    return true;
  }

  // Production iOS should prefer async acceptance because backgrounding often
  // kills long-lived XHR streams before the first byte arrives.
  if (!isDev && platformOs === 'ios') {
    return true;
  }

  return false;
}
