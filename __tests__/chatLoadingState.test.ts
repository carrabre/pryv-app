import { shouldShowThinkingAnimation } from '@/utils/chatLoadingState';

describe('shouldShowThinkingAnimation', () => {
  it('returns true while async reconciliation is pending even if status is ready', () => {
    expect(
      shouldShowThinkingAnimation({
        asyncPending: true,
        status: 'ready',
        dataStream: null,
      })
    ).toBe(true);
  });

  it('returns true when submitted', () => {
    expect(
      shouldShowThinkingAnimation({
        asyncPending: false,
        status: 'submitted',
        dataStream: null,
      })
    ).toBe(true);
  });

  it('returns true when streaming with no content yet', () => {
    expect(
      shouldShowThinkingAnimation({
        asyncPending: false,
        status: 'streaming',
        dataStream: null,
      })
    ).toBe(true);

    expect(
      shouldShowThinkingAnimation({
        asyncPending: false,
        status: 'streaming',
        dataStream: {
          messageId: 'm1',
          content: '',
        },
      })
    ).toBe(true);
  });

  it('returns false when streaming already has content', () => {
    expect(
      shouldShowThinkingAnimation({
        asyncPending: false,
        status: 'streaming',
        dataStream: {
          messageId: 'm1',
          content: 'Hello',
        },
      })
    ).toBe(false);
  });

  it('returns false when idle and no async work is pending', () => {
    expect(
      shouldShowThinkingAnimation({
        asyncPending: false,
        status: 'ready',
        dataStream: null,
      })
    ).toBe(false);
  });
});
