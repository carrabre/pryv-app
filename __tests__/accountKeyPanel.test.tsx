import React from 'react';
import renderer, { act } from 'react-test-renderer';
import { Text, TextInput, TouchableOpacity } from 'react-native';
import { formatRecoveryKey, type AccountKeysState } from '@/lib/chat/accountKeys';

const mockMigrate = jest.fn();
let mockState: AccountKeysState = { storageEpoch: 'legacy', manifest: null };
jest.mock('@/lib/chat/accountKeys', () => ({ ...jest.requireActual('@/lib/chat/accountKeys'), migrateToAccountKey: (options: unknown) => mockMigrate(options) }));
jest.mock('@/lib/chat/accountKeysClient', () => ({
  accountKeyTransport: () => ({}), invalidateChatKeyring: () => {}, loadAccountKeysState: async () => mockState, walletWrapKeyFor: () => async () => new Uint8Array(32),
}));
jest.mock('@/lib/chat/deviceKeyStore', () => ({ deviceKeyStore: { load: async () => null } }));
jest.mock('@/lib/chat/rollbackTokens', () => ({ rollbackTokens: { load: async () => null } }));
jest.mock('expo-clipboard', () => ({ setStringAsync: async () => {} }));
jest.mock('@/hooks/useThemeColor', () => ({ useThemeColor: () => '#000000' }));

// eslint-disable-next-line import/first
import { AccountKeyMigration } from '@/components/chat/AccountKeyMigration';

const open = async () => {
  let tree!: renderer.ReactTestRenderer;
  await act(async () => { tree = renderer.create(<AccountKeyMigration userHash={'a'.repeat(64)} walletAddress="0xabc" signMessage={async () => '0x'} />); });
  return {
    tree,
    texts: () => tree.root.findAllByType(Text).map((node) => node.props.children),
    press: (label: string) => tree.root.findAllByType(TouchableOpacity).find((button) => button.findAllByType(Text).some((node) => node.props.children === label))!.props.onPress(),
  };
};

it('goes on when the drawer closes the panel, and a reopened panel cannot start a second run', async () => {
  let finish!: (state: AccountKeysState) => void;
  mockMigrate.mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
  const first = await open();
  await act(async () => { await first.press('Move chats to an account key'); });
  const shown = first.texts().find((text) => typeof text === 'string' && /^[0-9a-f]{64}$/.test(text)) as string;
  await act(async () => { first.tree.root.findByType(TextInput).props.onChangeText(shown); });
  await act(async () => { void first.press('Start migration'); });
  expect(mockMigrate).toHaveBeenCalledTimes(1);
  expect(formatRecoveryKey(mockMigrate.mock.calls[0][0].setup.recoveryKey)).toBe(shown);
  mockState = { storageEpoch: 'migrating', manifest: null };
  await act(async () => { first.tree.unmount(); });

  const second = await open();
  expect(second.texts()).toContain('Still working on your chats. Keep Pryv open until this is done.');
  for (const label of ['Resume migration', 'Roll back']) expect(second.texts()).not.toContain(label);

  mockState = { storageEpoch: 'committed', manifest: null };
  await act(async () => { finish(mockState); });
  expect(second.texts()).toEqual(expect.arrayContaining(['Retire device key', 'Create a new recovery key']));
  await act(async () => { second.tree.unmount(); });
});
