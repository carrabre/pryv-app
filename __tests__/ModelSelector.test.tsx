import React from 'react';
import renderer, { act } from 'react-test-renderer';
import { ScrollView, Text, TextInput } from 'react-native';

import { ModelSelector } from '@/components/chat/ModelSelector';
import { chatModels } from '@/constants/models';

const mockHapticLight = jest.fn();

jest.mock('@/hooks/useThemeColor', () => ({
  useThemeColor: () => '#123456',
}));

jest.mock('@/utils/haptics', () => ({
  hapticLight: (...args: unknown[]) => mockHapticLight(...args),
}));

jest.mock('@/components/icons', () => ({
  CheckIcon: () => null,
  ChevronDownIcon: () => null,
  SearchIcon: () => null,
  XIcon: () => null,
}));

describe('ModelSelector', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('renders all 13 Dec 2026 models grouped by provider in a ScrollView and supports search & selection', () => {
    const onSelectModel = jest.fn();
    let tree!: renderer.ReactTestRenderer;

    act(() => {
      tree = renderer.create(
        <ModelSelector selectedModel="gpt-6.2-sol" onSelectModel={onSelectModel} />
      );
    });

    const trigger = tree.root.findByProps({ testID: 'model-selector' });
    act(() => {
      trigger.props.onPress();
    });

    expect(tree.root.findAllByType(ScrollView).length).toBeGreaterThan(0);

    for (const model of chatModels) {
      expect(
        tree.root.findByProps({ testID: `model-selector-item-${model.id}` })
      ).toBeTruthy();
    }

    const texts = tree.root.findAllByType(Text).map((node) => node.props.children);
    expect(texts).toEqual(expect.arrayContaining(['OpenAI', 'Anthropic', 'Google', 'xAI']));

    const searchInput = tree.root.findByType(TextInput);
    act(() => {
      searchInput.props.onChangeText('claude');
    });

    expect(
      tree.root.findAllByProps({ testID: 'model-selector-item-gpt-6.2-sol' })
    ).toHaveLength(0);
    const sonnetItem = tree.root.findByProps({
      testID: 'model-selector-item-claude-sonnet-5-5',
    });

    act(() => {
      sonnetItem.props.onPress();
    });

    expect(onSelectModel).toHaveBeenCalledWith('claude-sonnet-5-5');
    expect(mockHapticLight).toHaveBeenCalled();
  });
});
