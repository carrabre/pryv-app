export type PromptAppState = 'active' | 'background' | 'inactive' | string;

export interface PromptAsyncPreferenceOptions {
  appState: PromptAppState;
  isDev: boolean;
  platformOs: string;
  teeEnclaveUrl?: string | null;
}

const isProductionApiUrl = (value?: string | null) => {
  if (!value) {
    return false;
  }

  try {
    return new URL(value).hostname === 'api.pryv.ai';
  } catch {
    return false;
  }
};

export function shouldPreferAsyncPrompt({
  appState,
  isDev,
  platformOs: _platformOs,
  teeEnclaveUrl,
}: PromptAsyncPreferenceOptions): boolean {
  if (appState !== 'active') {
    return true;
  }

  if (isDev && !isProductionApiUrl(teeEnclaveUrl)) {
    return false;
  }

  return true;
}
