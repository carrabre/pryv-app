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
  // Keep normal foreground sends on the streaming path for immediate UX.
  // The backend's disconnect-safe job flow still covers background/reconcile.
  if (appState !== 'active') {
    return true;
  }

  return false;
}
