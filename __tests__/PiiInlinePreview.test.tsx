import React from 'react';
import renderer, { act } from 'react-test-renderer';

import { PiiInlinePreview } from '@/components/chat/PiiInlinePreview';
import type { PiiEntity } from '@/constants/pii';
import type { Attachment } from '@/utils/attachments';
import type { PiiPreviewResponse, PromptRequestBase } from '@/lib/pii/types';

jest.mock('@/hooks/useThemeColor', () => ({
  useThemeColor: () => '#123456',
}));

jest.mock('@/utils/haptics', () => ({
  hapticLight: jest.fn(),
}));

jest.mock('@/components/chat/ModelSelector', () => ({
  ModelSelector: ({ selectedModel }: { selectedModel: string }) => {
    const React = require('react');
    const { Text } = require('react-native');
    return React.createElement(Text, null, selectedModel);
  },
}));

jest.mock('@/components/icons', () => ({
  ArrowUpIcon: () => null,
  CheckIcon: () => null,
  ChevronDownIcon: () => null,
  FileIcon: () => null,
  XIcon: () => null,
}));

jest.mock('@/components/ui/Textarea', () => ({
  Textarea: (props: Record<string, unknown>) => {
    const React = require('react');
    const { TextInput } = require('react-native');
    return React.createElement(TextInput, props);
  },
}));

describe('PiiInlinePreview', () => {
  const baseDraftReq: PromptRequestBase = {
    message: {
      id: 'msg-1',
      role: 'user',
      createdAt: 1,
      content: 'Call me at 415-555-0123.',
    },
    modelId: 'gpt-5.4',
    provider: 'openai',
    userId: 'user-1',
    chatId: 'chat-1',
    piiEntities: ['PHONE_NUMBER' as PiiEntity],
    piiConfig: {
      preview: {
        includeRedactedMedia: true,
      },
      image: {
        scoreThreshold: 0.5,
        faces: {
          blur: true,
          method: 'auto',
          detectionStrength: 0.85,
          blurStrength: 0.9,
        },
      },
      pdf: {
        scoreThreshold: 0.5,
      },
    },
  };

  const basePreview: PiiPreviewResponse = {
    draftId: 'draft-1',
    draftDigest: 'digest-1',
    expiresAt: Date.now() + 60_000,
    preview: {
      provider: 'openai',
      modelId: 'gpt-5.4',
      cleanPrompt: 'Call me at <PHONE_NUMBER_1>.',
      contentForModel: [
        {
          type: 'input_text',
          text: 'Call me at <PHONE_NUMBER_1>.',
        },
      ],
      normalizedTools: null,
    },
    piiParameters: {
      '<PHONE_NUMBER_1>': '415-555-0123',
    },
  };

  const renderPreview = (props?: Partial<React.ComponentProps<typeof PiiInlinePreview>>) => {
    let tree: renderer.ReactTestRenderer;
    act(() => {
      tree = renderer.create(
        <PiiInlinePreview
          preview={basePreview}
          draftReq={baseDraftReq}
          draftText="Call me at 415-555-0123."
          attachments={[]}
          selectedModel="gpt-5.4"
          isPreviewing={false}
          isSending={false}
          onClose={jest.fn()}
          onRepreview={jest.fn()}
          onSend={jest.fn()}
          {...props}
        />
      );
    });
    return tree!;
  };

  it('shows the normalized redacted preview text in the inline textarea', () => {
    const tree = renderPreview();

    const input = tree.root.findByProps({ testID: 'pii-preview-text-input' });
    expect(input.props.value).toBe('Call me at <PHONE_NUMBER_1>.');
  });

  it('marks the preview stale after edits and refreshes with hydrated draft text', async () => {
    const onRepreview = jest.fn();
    const onSend = jest.fn();
    const tree = renderPreview({ onRepreview, onSend });

    const input = tree.root.findByProps({ testID: 'pii-preview-text-input' });
    await act(async () => {
      input.props.onChangeText('Text <PHONE_NUMBER_1> updated');
    });

    expect(tree.root.findByProps({ testID: 'pii-preview-stale-banner' })).toBeTruthy();
    expect(JSON.stringify(tree.toJSON())).toContain('Refresh Preview');

    const primaryButton = tree.root.findByProps({ testID: 'pii-preview-primary-button' });
    await act(async () => {
      primaryButton.props.onPress();
    });

    expect(onSend).not.toHaveBeenCalled();
    expect(onRepreview).toHaveBeenCalledWith(
      expect.objectContaining({
        nextDraftText: 'Text 415-555-0123 updated',
        nextModelId: 'gpt-5.4',
      })
    );
  });

  it('resets to a fresh preview after a new preview snapshot arrives', async () => {
    const tree = renderPreview();

    const input = tree.root.findByProps({ testID: 'pii-preview-text-input' });
    await act(async () => {
      input.props.onChangeText('Draft text 415-555-0123 updated');
    });

    expect(tree.root.findByProps({ testID: 'pii-preview-stale-banner' })).toBeTruthy();

    await act(async () => {
      tree.update(
        <PiiInlinePreview
          preview={{
            ...basePreview,
            draftDigest: 'digest-2',
            preview: {
              ...basePreview.preview,
              cleanPrompt: 'Draft text <PHONE_NUMBER_1> updated',
            },
          }}
          draftReq={{
            ...baseDraftReq,
            message: {
              ...baseDraftReq.message,
              content: 'Draft text 415-555-0123 updated',
            },
          }}
          draftText="Draft text 415-555-0123 updated"
          attachments={[]}
          selectedModel="gpt-5.4"
          isPreviewing={false}
          isSending={false}
          onClose={jest.fn()}
          onRepreview={jest.fn()}
          onSend={jest.fn()}
        />
      );
    });

    expect(() => tree.root.findByProps({ testID: 'pii-preview-stale-banner' })).toThrow();
    expect(JSON.stringify(tree.toJSON())).toContain('Approve & Send');
    expect(tree.root.findByProps({ testID: 'pii-preview-text-input' }).props.value).toBe(
      'Draft text <PHONE_NUMBER_1> updated'
    );
  });

  it('switches image and pdf cards back to original state when the preview becomes stale', async () => {
    const attachments: Attachment[] = [
      {
        type: 'image',
        name: 'photo.png',
        mimeType: 'image/png',
        size: 10,
        uri: 'https://cdn.example.com/original.png',
        dataUrl: 'data:image/png;base64,abc',
      },
      {
        type: 'pdf',
        name: 'taxes.pdf',
        mimeType: 'application/pdf',
        size: 10,
        uri: 'https://cdn.example.com/original.pdf',
      },
    ];

    const tree = renderPreview({
      preview: {
        ...basePreview,
        preview: {
          ...basePreview.preview,
          contentForModel: [
            ...(basePreview.preview.contentForModel as unknown[]),
            {
              type: 'input_image',
              original_image_url: 'https://cdn.example.com/original.png',
              redacted_image_url: 'https://cdn.example.com/redacted.png',
            },
            {
              type: 'input_pdf',
              pdf_url: 'https://cdn.example.com/original.pdf',
              redacted_pdf_url: 'https://cdn.example.com/redacted.pdf',
              fileName: 'taxes.pdf',
            },
          ],
        },
      },
      draftReq: {
        ...baseDraftReq,
        images: [{ url: 'https://cdn.example.com/original.png' }],
        pdfs: [{ base64: 'JVBERi0xLjQ=', fileName: 'taxes.pdf' }],
      },
      attachments,
    });

    const textNodes = tree.root.findAll(
      (node) => typeof node.props?.children === 'string' && node.props.children === 'Redacted'
    );
    expect(textNodes.length).toBeGreaterThan(0);

    const input = tree.root.findByProps({ testID: 'pii-preview-text-input' });
    await act(async () => {
      input.props.onChangeText('Updated text <PHONE_NUMBER_1>');
    });

    const originalNodes = tree.root.findAll(
      (node) => typeof node.props?.children === 'string' && node.props.children === 'Original'
    );
    expect(originalNodes.length).toBeGreaterThan(0);
  });
});
