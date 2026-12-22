import React from 'react';
import renderer, { act } from 'react-test-renderer';
import { Text } from 'react-native';

const mockLoadState = jest.fn();
let mockHistory: { id: string; title: string; isPlaceholder?: boolean }[] = [];
const mockAccount = { address: '0xabc', signMessage: async () => '0x' };
jest.mock('@/lib/chat/accountKeysClient', () => ({ loadAccountKeysState: () => mockLoadState() }));
jest.mock('@/providers/AccountProvider', () => ({ useAccount: () => ({ account: mockAccount, user: { encryptedChatV2Enabled: true } }) }));
jest.mock('@/providers/ChatHistoryProvider', () => ({ useChatHistoryContext: () => ({ chatHistory: mockHistory, refreshHistory: () => {} }) }));
jest.mock('@/providers/ChatProvider', () => ({ useChatContext: () => ({}) }));
jest.mock('@/components/chat/AccountPanel', () => ({ AccountPanel: () => null }));
jest.mock('@/components/chat/ChatHistoryItem', () => ({ ChatHistoryItem: () => null }));
jest.mock('@/components/chat/PryvBrandBall', () => ({ PryvBrandBall: () => null }));
jest.mock('@/components/LottieLoading', () => ({ LottieLoading: () => null }));
jest.mock('@/components/icons', () => ({ PlusIcon: () => null, SearchIcon: () => null, SettingsIcon: () => null, XIcon: () => null }));
jest.mock('@/hooks/useThemeColor', () => ({ useThemeColor: () => '#000000' }));
jest.mock('@/utils/haptics', () => ({ hapticLight: () => {}, hapticMedium: () => {} }));
jest.mock('react-native-toast-message', () => ({ __esModule: true, default: { show: () => {} } }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0 }) }));
jest.mock('react-native-gesture-handler', () => {
  const pan: any = { onUpdate: () => pan, onEnd: () => pan };
  return { GestureDetector: ({ children }: any) => children, Gesture: { Pan: () => pan } };
});
jest.mock('react-native-reanimated', () => ({
  __esModule: true, default: { View: 'AnimatedView' }, runOnJS: (fn: unknown) => fn, useAnimatedStyle: () => ({}), useSharedValue: (value: number) => ({ value }), withSpring: (value: number) => value, withTiming: (value: number) => value,
}));

// eslint-disable-next-line import/first
import { ChatDrawer } from '@/components/ChatDrawer';

const hint = async (props: object = {}) => {
  let tree!: renderer.ReactTestRenderer;
  await act(async () => {
    tree = renderer.create(<ChatDrawer isOpen panel="history" isAuthenticated userId={'a'.repeat(64)} onClose={() => {}} onPanelChange={() => {}} onSelectChat={() => {}} onNewChat={() => {}} {...props} />);
  });
  const shown = tree.root.findAllByType(Text).some((node) => /open only on this phone/.test([node.props.children].flat().join('')));
  await act(async () => { tree.unmount(); });
  return shown;
};

it('suggests a recovery key while only this phone can open the chats', async () => {
  mockLoadState.mockResolvedValue({ storageEpoch: 'legacy', manifest: null });
  expect(await hint()).toBe(false); // no chats yet
  mockHistory = [{ id: 'chat-1', title: 'First chat' }];
  expect(await hint()).toBe(true);
  mockLoadState.mockResolvedValue({ storageEpoch: 'committed', manifest: null });
  expect(await hint()).toBe(false);
  mockLoadState.mockRejectedValue(new Error('offline'));
  expect(await hint()).toBe(false);
});
