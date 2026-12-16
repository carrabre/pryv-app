import React from 'react';
import renderer, { act } from 'react-test-renderer';
import { View } from 'react-native';

import { MultimodalInput } from '@/components/chat/MultimodalInput';

const mockToastShow = jest.fn();
const mockHapticLight = jest.fn();
const mockOnRequestPreview = jest.fn();

jest.mock('expo-linear-gradient', () => ({
  LinearGradient: ({ children }: { children: React.ReactNode }) => {
    const React = require('react');
    const { View } = require('react-native');
    return React.createElement(View, null, children);
  },
}));

jest.mock('react-native-toast-message', () => ({
  __esModule: true,
  default: {
    show: (...args: unknown[]) => mockToastShow(...args),
  },
}));

jest.mock('@/hooks/useThemeColor', () => ({
  useThemeColor: () => '#123456',
}));

jest.mock('@/hooks/useSpeechToText', () => ({
  useSpeechToText: () => ({
    status: 'idle',
    error: null,
    modelDownloadProgress: null,
    startRecording: jest.fn(),
    stopRecording: jest.fn(),
  }),
}));

jest.mock('@/utils/attachments', () => ({
  pickFiles: jest.fn(),
  pickImages: jest.fn(),
  pickVideos: jest.fn(),
  takePhoto: jest.fn(),
}));

jest.mock('@/utils/haptics', () => ({
  hapticLight: (...args: unknown[]) => mockHapticLight(...args),
  hapticSuccess: jest.fn(),
}));

jest.mock('@/components/chat/PiiToggleButton', () => ({
  PiiToggleButton: () => null,
}));

jest.mock('@/components/chat/PryvBrandBall', () => ({
  PryvBrandBall: () => null,
}));

jest.mock('@/components/chat/PiiInlinePreview', () => ({
  PiiInlinePreview: () => null,
}));

jest.mock('@/components/icons', () => ({
  ArrowUpIcon: () => null,
  StopIcon: () => null,
  MicIcon: () => null,
  PaperclipIcon: () => null,
  XCircleIcon: () => null,
  GlobeIcon: () => null,
  EyeIcon: () => null,
}));

jest.mock('@/components/ui/Textarea', () => ({
  Textarea: ({ value, placeholder }: { value: string; placeholder?: string }) => {
    const React = require('react');
    const { Text } = require('react-native');
    return React.createElement(Text, null, value || placeholder || '');
  },
}));

const baseProps = {
  attachments: [],
  onChangeText: jest.fn(),
  onAddAttachments: jest.fn(),
  onRemoveAttachment: jest.fn(),
  onSubmit: jest.fn(),
  onStop: jest.fn(),
  onRequestPreview: mockOnRequestPreview,
  onHidePreview: jest.fn(),
  onPreviewRepreview: jest.fn(),
  onPreviewSend: jest.fn(),
  status: 'ready' as const,
  onPressPiiSettings: jest.fn(),
  piiEnabled: true,
  piiCount: 1,
  selectedModel: 'gpt-6.2-sol' as const,
  webSearchEnabled: false,
  onToggleWebSearch: jest.fn(),
};

describe('MultimodalInput', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('shows an info toast when Show Preview is tapped with an empty draft', () => {
    let tree: renderer.ReactTestRenderer;
    act(() => {
      tree = renderer.create(
        <MultimodalInput
          {...baseProps}
          value=""
          headerAccessory={<View />}
        />
      );
    });

    const button = tree!.root.findByProps({ testID: 'show-preview-button' });
    act(() => {
      button.props.onPress();
    });

    expect(mockHapticLight).toHaveBeenCalled();
    expect(mockOnRequestPreview).not.toHaveBeenCalled();
    expect(mockToastShow).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'info',
        text1: 'Add a question or a file before previewing.',
      })
    );
  });

  it('uses Show Preview as the explicit preview entrypoint when draft text exists', () => {
    let tree: renderer.ReactTestRenderer;
    act(() => {
      tree = renderer.create(
        <MultimodalInput
          {...baseProps}
          value="hello"
          headerAccessory={<View />}
        />
      );
    });

    const button = tree!.root.findByProps({ testID: 'show-preview-button' });
    act(() => {
      button.props.onPress();
    });

    expect(mockHapticLight).toHaveBeenCalled();
    expect(mockOnRequestPreview).toHaveBeenCalledTimes(1);
    expect(mockToastShow).not.toHaveBeenCalled();
    expect(JSON.stringify(tree!.toJSON())).toContain('Show Preview');
  });
});
