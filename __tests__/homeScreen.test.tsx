import React from 'react';
import renderer, { act } from 'react-test-renderer';
import { Pressable } from 'react-native';

const mockUseRouter = jest.fn();
const mockUseLocalSearchParams = jest.fn();
const mockUseThemeColor = jest.fn();

jest.mock('expo-router', () => ({
  useRouter: () => mockUseRouter(),
  useLocalSearchParams: () => mockUseLocalSearchParams(),
}));

jest.mock('react-native-safe-area-context', () => ({
  SafeAreaView: ({ children }: { children: React.ReactNode }) => children,
}));

jest.mock('@/hooks/useThemeColor', () => ({
  useThemeColor: (...args: unknown[]) => mockUseThemeColor(...args),
}));

jest.mock('@/components/AuthSheet', () => ({
  AuthSheet: () => null,
}));

jest.mock('@/components/PryvLogo', () => ({
  PryvLogo: () => null,
}));

const { HomeScreen } = require('@/screens/HomeScreen');

describe('HomeScreen', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockUseThemeColor.mockReturnValue('#123456');
    mockUseLocalSearchParams.mockReturnValue({});
  });

  it('opens sign in when the homepage surface is tapped', () => {
    const push = jest.fn();
    mockUseRouter.mockReturnValue({ push, replace: jest.fn() });

    let tree: renderer.ReactTestRenderer;
    act(() => {
      tree = renderer.create(<HomeScreen />);
    });

    const fullScreenPressable = tree!.root.findByType(Pressable);

    act(() => {
      fullScreenPressable.props.onPress();
    });

    expect(push).toHaveBeenCalledWith({
      pathname: '/',
      params: { overlay: 'auth' },
    });
  });
});
