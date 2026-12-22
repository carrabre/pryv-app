import React from 'react';
import renderer, { act } from 'react-test-renderer';
import { HomeScreen } from '@/screens/HomeScreen';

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
  AuthSheet: (props: Record<string, unknown>) => {
    const React = jest.requireActual<typeof import('react')>('react');
    return React.createElement('AuthSheet', props);
  },
}));

jest.mock('@/components/PryvLogo', () => ({
  PryvLogo: () => null,
}));

describe('HomeScreen', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockUseThemeColor.mockReturnValue('#123456');
    mockUseLocalSearchParams.mockReturnValue({});
  });

  it('shows sign in as soon as the homepage opens', () => {
    mockUseRouter.mockReturnValue({ push: jest.fn(), replace: jest.fn() });

    let tree: renderer.ReactTestRenderer;
    act(() => {
      tree = renderer.create(<HomeScreen />);
    });

    const authSheet = tree!.root.findByType('AuthSheet' as unknown as React.ElementType);

    expect(authSheet.props.allowDismiss).toBe(true);
  });

  it('can dismiss and reopen sign in from the homepage logo', () => {
    const push = jest.fn();
    const replace = jest.fn();
    mockUseRouter.mockReturnValue({ push, replace });

    let tree: renderer.ReactTestRenderer;
    act(() => {
      tree = renderer.create(<HomeScreen />);
    });

    const authSheet = tree!.root.findByType('AuthSheet' as unknown as React.ElementType);

    act(() => {
      authSheet.props.onDismiss();
    });

    expect(replace).toHaveBeenCalledWith('/');
    expect(
      tree!.root.findAllByType('AuthSheet' as unknown as React.ElementType)
    ).toHaveLength(0);

    const fullScreenPressable = tree!.root.findByProps({ accessibilityLabel: 'Open sign in' });

    act(() => {
      fullScreenPressable.props.onPress();
    });

    expect(push).toHaveBeenCalledWith({
      pathname: '/',
      params: { overlay: 'auth' },
    });
  });
});
