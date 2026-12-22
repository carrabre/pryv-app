import React from 'react';
import renderer, { act } from 'react-test-renderer';
import { NotificationsProvider } from '@/providers/NotificationsProvider';

const mockPush = jest.fn();
jest.mock('expo-router', () => ({ useRouter: () => ({ push: mockPush }) }));
jest.mock('@/providers/AccountProvider', () => ({ useAccount: () => ({ isAuthenticated: true, userHash: 'a'.repeat(64) }) }));
const mockAsk = jest.fn(async () => ({ status: 'granted' }));
const mockToken = jest.fn(async () => ({ data: 'ExponentPushToken[x]' }));
let mockTap: (response: object) => void = () => {};
jest.mock('expo-notifications', () => ({
  setNotificationHandler: () => {},
  getPermissionsAsync: async () => ({ status: 'undetermined' }),
  requestPermissionsAsync: () => mockAsk(),
  getExpoPushTokenAsync: () => mockToken(),
  addNotificationResponseReceivedListener: (listener: typeof mockTap) => {
    mockTap = listener;
    return { remove: () => {} };
  },
}));

it('asks for nothing and registers nothing, because no server can send a notification', async () => {
  global.fetch = jest.fn();
  await act(async () => { renderer.create(<NotificationsProvider>{null}</NotificationsProvider>); });
  expect(mockAsk).not.toHaveBeenCalled();
  expect(mockToken).not.toHaveBeenCalled();
  expect(global.fetch).not.toHaveBeenCalled();
  mockTap({ notification: { request: { content: { data: { chatId: 'chat-1' } } } } });
  expect(mockPush).toHaveBeenCalledWith({ pathname: '/chat', params: { chatId: 'chat-1' } });
});
