import { hasStoredAnswer } from '@/utils/recoveredAnswer';

const STARTED = 1766000000000;
// A stored chat after an interrupted prompt: the user's new message is there (or not yet), and an
// earlier exchange's answer sits in the same chat.
const stale = { id: 'assistant-old', role: 'assistant', content: 'An earlier answer', createdAt: STARTED + 5000 };
const chat = [
  { id: 'user-old', role: 'user', content: 'Earlier question', createdAt: STARTED - 60000 },
  { id: 'user-new', role: 'user', content: 'New question', createdAt: STARTED },
  stale,
];

describe('stored answers for a pending prompt', () => {
  const saved = process.env.EXPO_PUBLIC_REQUIRE_VERIFIED_INFERENCE;
  afterEach(() => {
    if (saved === undefined) delete process.env.EXPO_PUBLIC_REQUIRE_VERIFIED_INFERENCE;
    else process.env.EXPO_PUBLIC_REQUIRE_VERIFIED_INFERENCE = saved;
  });

  it('never accepts a stale earlier answer in verified-only builds, only the announced assistant id', () => {
    process.env.EXPO_PUBLIC_REQUIRE_VERIFIED_INFERENCE = 'true';
    // Every heuristic the default build uses would take the stale answer here.
    for (const pending of [
      { assistantMessageId: 'assistant-new', anchorMessageId: 'user-new', anchorStartedAt: STARTED },
      { assistantMessageId: 'assistant-new', anchorMessageId: 'missing-user', anchorStartedAt: STARTED },
      { assistantMessageId: null, anchorMessageId: 'user-new', anchorStartedAt: STARTED },
      { assistantMessageId: null, anchorMessageId: null, anchorStartedAt: null },
    ]) {
      expect(hasStoredAnswer(chat, pending)).toBe(false);
    }
    const answered = [...chat, { id: 'assistant-new', role: 'assistant', content: 'The real answer', createdAt: STARTED + 9000 }];
    expect(hasStoredAnswer(answered, { assistantMessageId: 'assistant-new', anchorMessageId: 'user-new' })).toBe(true);
    // An empty message under the right id is no answer either.
    expect(hasStoredAnswer([...chat, { id: 'assistant-new', role: 'assistant', content: ' ' }], { assistantMessageId: 'assistant-new' })).toBe(false);
  });

  it('keeps the anchor and timestamp heuristic in default builds', () => {
    delete process.env.EXPO_PUBLIC_REQUIRE_VERIFIED_INFERENCE;
    expect(hasStoredAnswer(chat, { anchorMessageId: 'user-new' })).toBe(true);
    expect(hasStoredAnswer(chat.slice(0, 2), { anchorMessageId: 'user-new' })).toBe(false);
    expect(hasStoredAnswer(chat, { anchorMessageId: 'missing-user', anchorStartedAt: STARTED + 6000 })).toBe(false);
    expect(hasStoredAnswer(chat, {})).toBe(true);
    expect(hasStoredAnswer([], {})).toBe(false);
  });
});
