export type PromptAppState = 'active' | 'background' | 'inactive' | string;

export interface PromptAsyncPreferenceOptions {
  appState: PromptAppState;
  isDev: boolean;
  platformOs: string;
}

export function shouldPreferAsyncPrompt({
  appState,
  isDev: _isDev,
  platformOs: _platformOs,
}: PromptAsyncPreferenceOptions): boolean {
  return appState !== 'active';
}
