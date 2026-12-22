export type PromptAppState = 'active' | 'background' | 'inactive' | string;

export interface PromptAsyncPreferenceOptions {
  appState: PromptAppState;
  isDev: boolean;
  platformOs: string;
  teeEnclaveUrl?: string | null;
}

export function shouldPreferAsyncPrompt({
  appState,
  isDev,
  platformOs: _platformOs,
  teeEnclaveUrl: _teeEnclaveUrl,
}: PromptAsyncPreferenceOptions): boolean {
  if (appState !== 'active') {
    return true;
  }

  if (isDev) {
    return false;
  }

  return true;
}
