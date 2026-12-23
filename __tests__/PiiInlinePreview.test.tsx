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

jest.mock('@/components/chat/Gpt54ThinkingSelector', () => ({
  Gpt54ThinkingSelector: ({ selectedEffort }: { selectedEffort: string }) => {
    const React = require('react');
    const { Text } = require('react-native');
    return React.createElement(Text, null, selectedEffort);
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
  const getTextContent = (value: unknown): string => {
    if (typeof value === 'string') {
      return value;
    }
    if (Array.isArray(value)) {
      return value.map(getTextContent).join('');
    }
    return '';
  };

  const findPressableByText = (tree: renderer.ReactTestRenderer, label: string) => {
    const match = tree.root
      .findAll((node) => typeof node.props?.onPress === 'function')
      .find(
        (node) =>
          node.findAll(
            (child) => getTextContent(child.props?.children) === label
          ).length > 0
      );

    if (!match) {
      throw new Error(`Unable to find pressable with label "${label}"`);
    }

    return match;
  };

  const baseDraftReq: PromptRequestBase = {
    message: {
      id: 'msg-1',
      role: 'user',
      createdAt: 1,
      content: 'Call me at 415-555-0123.',
    },
    modelId: 'gpt-6.2-sol',
    provider: 'openai',
    userId: 'user-1',
    chatId: 'chat-1',
    piiEntities: ['PHONE_NUMBER' as PiiEntity],
    piiConfig: {
      preview: {
        includeRedactedMedia: true,
      },
      analysis: {
        scoreThreshold: 0.5,
      },
      image: {
        enabled: true,
        entities: ['PHONE_NUMBER' as PiiEntity],
        scoreThreshold: 0.5,
        faces: {
          blur: true,
          method: 'auto',
          detectionStrength: 0.85,
          blurStrength: 0.9,
        },
      },
      pdf: {
        enabled: true,
        entities: ['PHONE_NUMBER' as PiiEntity],
        scoreThreshold: 0.5,
      },
      csv: {
        enabled: true,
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
      modelId: 'gpt-6.2-sol',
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
          selectedModel="gpt-6.2-sol"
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
    expect(JSON.stringify(tree.toJSON())).toContain('Show Preview to send');

    const primaryButton = tree.root.findByProps({ testID: 'pii-preview-primary-button' });
    await act(async () => {
      primaryButton.props.onPress();
    });

    expect(onSend).not.toHaveBeenCalled();
    expect(onRepreview).toHaveBeenCalledWith(
      expect.objectContaining({
        nextDraftText: 'Text 415-555-0123 updated',
        nextModelId: 'gpt-6.2-sol',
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
          selectedModel="gpt-6.2-sol"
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

  it('renders a csv preview card in the mixed media stack', () => {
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
      {
        type: 'csv',
        name: 'contacts.csv',
        mimeType: 'text/csv',
        text: 'name,email\nAda,<EMAIL_ADDRESS_1>',
        rowCount: 2,
        columnCount: 2,
        delimiter: ',',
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
            {
              type: 'input_csv',
              file_name: 'contacts.csv',
              text: 'name,email\nAda,<EMAIL_ADDRESS_1>',
              row_count: 2,
              column_count: 2,
              delimiter: ',',
            },
          ],
        },
      },
      draftReq: {
        ...baseDraftReq,
        images: [{ url: 'https://cdn.example.com/original.png' }],
        pdfs: [{ base64: 'JVBERi0xLjQ=', fileName: 'taxes.pdf' }],
        csvs: [
          {
            fileName: 'contacts.csv',
            text: 'name,email\nAda,ada@example.com',
            rowCount: 2,
            columnCount: 2,
            delimiter: ',',
          },
        ],
      },
      attachments,
    });

    expect(JSON.stringify(tree.toJSON())).toContain('contacts.csv');
    expect(JSON.stringify(tree.toJSON())).toContain('Showing up to');
    expect(JSON.stringify(tree.toJSON())).toContain('columns');
  });

  it('shows hidden and unavailable csv states from preview artifacts', () => {
    const hiddenTree = renderPreview({
      preview: {
        ...basePreview,
        preview: {
          ...basePreview.preview,
          contentForModel: [
            ...(basePreview.preview.contentForModel as unknown[]),
            {
              type: 'input_csv',
              omitted: true,
              file_name: 'contacts.csv',
            },
          ],
        },
      },
      draftReq: {
        ...baseDraftReq,
        csvs: [
          {
            fileName: 'contacts.csv',
            text: 'name,email\nAda,ada@example.com',
            rowCount: 2,
            columnCount: 2,
            delimiter: ',',
          },
        ],
      },
      attachments: [
        {
          type: 'csv',
          name: 'contacts.csv',
          mimeType: 'text/csv',
          text: 'name,email\nAda,ada@example.com',
          rowCount: 2,
          columnCount: 2,
          delimiter: ',',
        },
      ],
    });

    expect(JSON.stringify(hiddenTree.toJSON())).toContain('Redacted CSV preview is hidden.');

    const unavailableTree = renderPreview({
      preview: {
        ...basePreview,
        preview: {
          ...basePreview.preview,
          contentForModel: [
            ...(basePreview.preview.contentForModel as unknown[]),
            {
              type: 'input_csv',
              file_name: 'contacts.csv',
            },
          ],
        },
      },
      draftReq: {
        ...baseDraftReq,
        csvs: [
          {
            fileName: 'contacts.csv',
            text: 'name,email\nAda,ada@example.com',
            rowCount: 2,
            columnCount: 2,
            delimiter: ',',
          },
        ],
      },
      attachments: [
        {
          type: 'csv',
          name: 'contacts.csv',
          mimeType: 'text/csv',
          text: 'name,email\nAda,ada@example.com',
          rowCount: 2,
          columnCount: 2,
          delimiter: ',',
        },
      ],
    });

    expect(JSON.stringify(unavailableTree.toJSON())).toContain('Preview CSV unavailable.');
  });

  it('keeps CSV redaction enabled and visible in the advanced drawer', async () => {
    const onRepreview = jest.fn();
    const tree = renderPreview({
      onRepreview,
      preview: {
        ...basePreview,
        preview: {
          ...basePreview.preview,
          contentForModel: [
            ...(basePreview.preview.contentForModel as unknown[]),
            {
              type: 'input_csv',
              file_name: 'contacts.csv',
              text: 'name,email\nAda,<EMAIL_ADDRESS_1>',
              row_count: 2,
              column_count: 2,
              delimiter: ',',
            },
          ],
        },
      },
      draftReq: {
        ...baseDraftReq,
        csvs: [
          {
            fileName: 'contacts.csv',
            text: 'name,email\nAda,ada@example.com',
            rowCount: 2,
            columnCount: 2,
            delimiter: ',',
          },
        ],
      },
      attachments: [
        {
          type: 'csv',
          name: 'contacts.csv',
          mimeType: 'text/csv',
          text: 'name,email\nAda,ada@example.com',
          rowCount: 2,
          columnCount: 2,
          delimiter: ',',
        },
      ],
    });

    expect(findPressableByText(tree, 'CSV').props.disabled).toBe(true);
    await act(async () => {
      tree.root.findByProps({ testID: 'pii-advanced-controls-toggle' }).props.onPress();
    });
    expect(JSON.stringify(tree.toJSON())).toContain('Redact CSVs');
    expect(onRepreview).not.toHaveBeenCalled();
  });

  const allText = (tree: renderer.ReactTestRenderer) =>
    tree.root.findAll((node) => typeof node.type === 'string').flatMap((node) => node.children.filter((child) => typeof child === 'string')).join(' ');

  it('shows the links and the earlier messages that go out with the text', () => {
    const tree = renderPreview({
      preview: { ...basePreview, urls: ['https://booking.example/reset?token=RESET-7731'], context: 'User: <PERSON_1> asked about a flight.' },
    });
    expect(allText(tree)).toMatch(/Links sent in full/);
    expect(allText(tree)).toContain('https://booking.example/reset?token=RESET-7731');
    expect(allText(tree)).not.toContain('asked about a flight');
    const panel = tree.root.findByProps({ testID: 'pii-preview-context' });
    act(() => panel.find((node) => typeof node.props.onPress === 'function' && node.props.accessibilityRole === 'button').props.onPress());
    expect(allText(tree)).toContain('User: <PERSON_1> asked about a flight.');

    const plain = renderPreview();
    expect(plain.root.findAllByProps({ testID: 'pii-preview-links' })).toHaveLength(0);
    expect(plain.root.findAllByProps({ testID: 'pii-preview-context' })).toHaveLength(0);
  });

  it('lists types this version does not know as redacted, and does not let anyone turn them off', () => {
    const cleanPrompt = '<SECRET_1> <CREDIT_CARD_LAST4_1> <FI_PERSONAL_IDENTITY_CODE_1>';
    const tree = renderPreview({
      draftReq: { ...baseDraftReq, piiEntities: ['SECRET', 'CREDIT_CARD_LAST4'] },
      preview: {
        ...basePreview,
        preview: { ...basePreview.preview, cleanPrompt },
        piiParameters: { '<SECRET_1>': 'hunter2', '<CREDIT_CARD_LAST4_1>': '4242', '<FI_PERSONAL_IDENTITY_CODE_1>': '131052-308T' },
      },
    });
    const chip = (label: string) => findPressableByText(tree, label).props;
    expect(chip('Passwords & Keys').accessibilityState).toEqual({ selected: true, disabled: false });
    expect(chip('Credit Card Last 4').accessibilityState).toEqual({ selected: true, disabled: false });
    expect(chip('Fi Personal Identity Code').accessibilityState).toEqual({ selected: true, disabled: true });
  });

  it('says when only the first rows of a table are sent', () => {
    const table = { type: 'input_csv', text: 'id,qty\n1,2', rowCount: 20001, columnCount: 2 };
    const render = (part: object) =>
      allText(renderPreview({
        attachments: [{ name: 'a.csv', type: 'csv', text: 'id,qty\n1,2', mimeType: 'text/csv' }],
        preview: { ...basePreview, preview: { ...basePreview.preview, contentForModel: [...(basePreview.preview.contentForModel as object[]), part] } },
      }));
    expect(render({ ...table, sentRowCount: 12418 })).toMatch(/Only its first 12418 rows are sent to the model/);
    expect(render(table)).not.toMatch(/rows are sent/);
  });

  it('has no strictness control: it changed nothing for text and worked backwards for images', async () => {
    const tree = renderPreview();
    await act(async () => {
      tree.root.findAll((node) => node.props.testID === 'pii-advanced-controls-toggle' && typeof node.props.onPress === 'function')[0].props.onPress();
    });
    expect(allText(tree)).toContain('Redaction coverage');
    expect(allText(tree)).not.toMatch(/strictness/i);
  });

  it('renders an inline base64 PDF preview without creating a duplicate CSV card', () => {
    const tree = renderPreview({
      attachments: [
        {
          name: 'letter.pdf',
          type: 'pdf',
          dataUrl: 'data:application/pdf;base64,JVBERi0xLjQK',
          mimeType: 'application/pdf',
        },
      ],
      preview: {
        ...basePreview,
        preview: {
          ...basePreview.preview,
          contentForModel: [
            { type: 'input_text', text: 'This is the copper pdf.' },
            { type: 'input_pdf', file_name: 'document-1.pdf', base64: 'JVBERi0xLjQK' } as any,
          ],
        },
      },
    });
    const text = allText(tree);
    expect(text).toContain('Inline PDF preview is not available on mobile.');
    expect(text).not.toContain('Preview PDF unavailable.');
    expect(text).not.toContain('Preview CSV unavailable.');
  });
});
