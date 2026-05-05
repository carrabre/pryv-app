import {
  createPromptFailureError,
  normalizePromptFailure,
} from '@/utils/promptFailure';

describe('prompt failure normalization', () => {
  it('shows a generic user message while preserving upstream failure details', () => {
    const failure = normalizePromptFailure({
      snapshot: {
        jobId: 'job-upstream-1',
        requestId: 'req-upstream-1',
        error: {
          code: 'UPSTREAM_GENERATION_FAILED',
          message:
            'peer closed connection without sending complete message body (incomplete chunked read)',
        },
      },
    });

    expect(failure).toEqual({
      userMessage: 'Generation failed. Please retry.',
      rawMessage:
        'peer closed connection without sending complete message body (incomplete chunked read)',
      code: 'UPSTREAM_GENERATION_FAILED',
      requestId: 'req-upstream-1',
      jobId: 'job-upstream-1',
    });

    const error = createPromptFailureError(failure);

    expect(error.name).toBe('PromptFailureError');
    expect(error.message).toBe(
      'peer closed connection without sending complete message body (incomplete chunked read)'
    );
    expect(error.userMessage).toBe('Generation failed. Please retry.');
    expect(error.rawMessage).toBe(
      'peer closed connection without sending complete message body (incomplete chunked read)'
    );
  });
});

