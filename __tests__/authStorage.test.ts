import { getAuthStorageKeysToClear } from '@/utils/authStorage';

describe('auth storage cleanup', () => {
  it('clears Apple appAccountToken keys during logout cleanup', () => {
    expect(
      getAuthStorageKeysToClear([
        'pryv_user_hash_0xabc',
        'pryv_app_account_token_user-1',
        'queued_prompt_drafts:v1',
        'pryv.appleIapDebugTrace.v1',
        'walletAddress',
        'safe_to_keep',
      ])
    ).toEqual([
      'pryv_user_hash_0xabc',
      'pryv_app_account_token_user-1',
      'queued_prompt_drafts:v1',
      'pryv.appleIapDebugTrace.v1',
      'walletAddress',
    ]);
  });
});
