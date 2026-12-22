import type { ComponentType } from 'react';
import { Redirect } from 'expo-router';

// Production bundles compile __DEV__ to false, so Metro drops this require together with
// the screen, its checks and the harness client. Only the redirect stays.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const DevSelfTestScreen: ComponentType | null = __DEV__ ? require('@/screens/DevSelfTestScreen').DevSelfTestScreen : null;

export default function DevSelfTestRoute() {
  return DevSelfTestScreen ? <DevSelfTestScreen /> : <Redirect href="/" />;
}
