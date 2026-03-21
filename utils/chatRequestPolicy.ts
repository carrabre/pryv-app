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

  return platformOs === 'ios' && !isDev;
}
