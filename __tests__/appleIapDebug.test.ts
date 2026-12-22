import AsyncStorage from '@react-native-async-storage/async-storage';

const mockFlags = { APPLE_IAP_DEBUG_PANEL_ENABLED: false };
jest.mock('@/subscriptions/constants', () => mockFlags);
jest.mock('@react-native-async-storage/async-storage', () => ({ __esModule: true, default: { getItem: jest.fn(async () => null), setItem: jest.fn(async () => {}) } }));

it('keeps a purchase trace only in builds with the debug panel', async () => {
  const info = jest.spyOn(console, 'info').mockImplementation(() => {});
  const { recordAppleIapDebugEvent } = jest.requireActual('@/subscriptions/appleIapDebug') as typeof import('@/subscriptions/appleIapDebug');
  await expect(recordAppleIapDebugEvent('session', 'purchase.start', { productId: 'pryv.basic' })).resolves.toMatchObject({ step: 'purchase.start' });
  expect(info).not.toHaveBeenCalled();
  expect(AsyncStorage.setItem).not.toHaveBeenCalled();

  mockFlags.APPLE_IAP_DEBUG_PANEL_ENABLED = true;
  await recordAppleIapDebugEvent('session', 'purchase.start');
  expect(info).toHaveBeenCalledTimes(1);
  expect(AsyncStorage.setItem).toHaveBeenCalledTimes(1);
});
