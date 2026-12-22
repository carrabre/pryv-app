import { describeDeletion, type DeleteAccountResponse } from '@/services/accountDeletion';

const deletion = (remaining?: DeleteAccountResponse['remaining']): DeleteAccountResponse => ({
  success: true,
  message: 'Your account data has been deleted.',
  deleted: { chats: 12, chatHistory: true, subscription: !remaining?.subscription, user: true },
  remaining,
});
const subscription = { provider: 'apple' as const, status: 'active', cancelAtPeriodEnd: false, currentPeriodEnd: 1 };

it('reads the field names the server sends', () => {
  const text = describeDeletion(deletion({}));
  expect(text).toContain('Chat history: Deleted');
  expect(text).not.toMatch(/subscription/i);
  // A server that predates `remaining`.
  expect(describeDeletion(deletion())).toContain('Profile: Deleted');
});

it('says that a subscription is still billed, and where to cancel it', () => {
  expect(describeDeletion(deletion({ subscription }))).toMatch(/Apple subscription was not cancelled and is still billed\. .*Settings app/);
  expect(describeDeletion(deletion({ subscription: { ...subscription, provider: 'stripe' } }))).toMatch(/Stripe subscription was not cancelled and is still billed/);
  expect(describeDeletion(deletion({ subscription: { ...subscription, cancelAtPeriodEnd: true } }))).toMatch(/already cancelled/);
});
