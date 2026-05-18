export type PromptAppState = 'active' | 'background' | 'inactive' | string;

export interface PromptAsyncPreferenceOptions {
  appState: PromptAppState;
  isDev: boolean;
  platformOs: string;
  teeEnclaveUrl?: string | null;
}

const PUBLIC_PRYV_API_HOSTS = new Set([
  'api.pryv.ai',
  'test.pryv.ai',
  'dev.pryv.ai',
  'api-sandbox.pryv.ai',
]);

const isPublicPryvApiUrl = (value?: string | null) => {
  if (!value) {
    return false;
  }

  try {
    return PUBLIC_PRYV_API_HOSTS.has(new URL(value).hostname);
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

  if (isDev && !isPublicPryvApiUrl(teeEnclaveUrl)) {
    return false;
  }

  return true;
}
