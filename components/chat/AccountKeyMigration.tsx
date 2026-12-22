import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as Clipboard from 'expo-clipboard';
import { Alert, AppState, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import {
  cancelRollback,
  formatRecoveryKey,
  migrateToAccountKey,
  ownRollbackToken,
  parseRecoveryKey,
  prepareAccountKeySetup,
  replaceRecoveryKey,
  retireWalletKey,
  rollbackAccountKeyMigration,
  RollbackResumeRequiredError,
  StorageRegressedError,
  unlockAccountKey,
  type AccountKeySetup,
  type AccountKeysState,
} from '@/lib/chat/accountKeys';
import {
  accountKeyTransport,
  invalidateChatKeyring,
  loadAccountKeysState,
  RollbackPendingError,
  runOwnRollback,
  walletWrapKeyFor,
} from '@/lib/chat/accountKeysClient';
import { deviceKeyStore } from '@/lib/chat/deviceKeyStore';
import { rollbackTokens } from '@/lib/chat/rollbackTokens';
import { rememberAccountKey } from '@/lib/chat/encryptedV2';
import { useThemeColor } from '@/hooks/useThemeColor';

type Step = 'start' | 'resume' | 'rollback' | 'retire' | 'unlock' | 'recovery';

// A run goes on when the drawer closes this panel: it works on its own copies of the keys. A panel
// opened meanwhile waits for it and offers nothing that could start a second one.
const runs = new Map<string, Promise<void>>();

// Same steps and wording as pryv-chat-ui components/chat/account-key-migration.tsx.
const STEPS: Record<Step, { title: string; text: string; action: string }> = {
  start: {
    title: 'Save your recovery key',
    text: 'Chats will move to a random account key that works on every device with your recovery key. Store this recovery key somewhere safe, then type it below. It is the only way into your chats on another device, and on this one after you sign out.',
    action: 'Start migration',
  },
  resume: {
    title: 'Resume migration',
    text: 'Re-encrypts the chats that still use this device’s key, then switches this account to the account key.',
    action: 'Resume',
  },
  rollback: {
    title: 'Roll back to this device’s key',
    text: 'Chats return to a key kept only on this device and the account key is discarded. Your recovery key will no longer work.',
    action: 'Roll back',
  },
  retire: {
    title: 'Retire the device key',
    text: 'Deletes every copy encrypted with the device key on the server. This cannot be undone. Enter your recovery key to continue.',
    action: 'Retire device key',
  },
  unlock: {
    title: 'Unlock with your recovery key',
    text: 'This device has not stored your account key yet. Enter your recovery key once to open your chats here.',
    action: 'Unlock',
  },
  recovery: {
    title: 'Create a new recovery key',
    text: 'This key replaces your current recovery key, which then stops working. Store it somewhere safe, then type it below. If this step reports an error, keep both keys until it succeeds.',
    action: 'Replace recovery key',
  },
};

const DESCRIPTIONS: Record<AccountKeysState['storageEpoch'], string> = {
  legacy: 'Chats are encrypted with a key kept only on this device. If you lose the device, you lose the chats. Create an account key and save its recovery key.',
  migrating: 'Migration in progress. Copies under the device key are kept until you finish.',
  committed: 'Chats use your account key. Copies under the device key remain until you retire them.',
  retired: 'Chats use your account key. Copies under the device key are deleted.',
};

export function AccountKeyMigration({
  userHash,
  walletAddress,
  signMessage,
  onChanged,
}: {
  userHash: string;
  walletAddress: string;
  signMessage: (message: string) => Promise<string>;
  onChanged?: () => void;
}) {
  const text = useThemeColor({}, 'text');
  const accent = useThemeColor({}, 'tint');
  // A parent may pass a new signMessage on every render: read the latest through a ref, so the
  // storage state is not fetched (a signed request) on each render.
  const signRef = useRef(signMessage);
  signRef.current = signMessage;
  const identity = useMemo(
    () => ({ userHash, walletAddress, signMessage: (message: string) => signRef.current(message) }),
    [userHash, walletAddress]
  );
  const [state, setState] = useState<AccountKeysState | null>(null);
  const [regressed, setRegressed] = useState(false);
  // A rollback this device started is pending: it resumes after a confirmation.
  const [ownRollback, setOwnRollback] = useState(false);
  const [locked, setLocked] = useState(false);
  const [step, setStep] = useState<Step | null>(null);
  const [setup, setSetup] = useState<AccountKeySetup | null>(null);
  const [entry, setEntry] = useState('');
  const [progress, setProgress] = useState('');
  const [busy, setBusy] = useState(false);
  // The recovery key is masked whenever the app leaves the foreground (inactive included, so it
  // stays out of the app switcher snapshot) until the user shows it again.
  const [masked, setMasked] = useState(false);
  const setupRef = useRef<AccountKeySetup | null>(null);
  setupRef.current = setup;
  const clipboardTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const copied = useRef(false);

  const clearClipboard = useCallback(() => {
    if (clipboardTimer.current) clearTimeout(clipboardTimer.current);
    clipboardTimer.current = null;
    if (copied.current) {
      copied.current = false;
      void Clipboard.setStringAsync('').catch(() => {});
    }
  }, []);

  const refresh = useCallback(async () => {
    const show = async (next: AccountKeysState, own: boolean) => {
      const stored = next.manifest ? await deviceKeyStore.load(userHash).catch(() => null) : null;
      setOwnRollback(own);
      setRegressed(false);
      setState(next);
      setLocked(!!next.manifest && stored?.accountKeyId !== next.manifest.accountKeyId);
    };
    try {
      const next = await loadAccountKeysState(identity, true);
      await show(next, ownRollbackToken(await rollbackTokens.load(userHash).catch(() => null), next.manifest) !== null);
    } catch (error) {
      // This device's own unfinished rollback: chats stay unsaved until the user resumes it here.
      if (error instanceof RollbackPendingError) return show(error.state, true);
      setRegressed(error instanceof StorageRegressedError);
      if (!(error instanceof StorageRegressedError)) throw error;
    }
  }, [identity, userHash]);

  const close = useCallback(() => {
    setSetup((current) => {
      current?.account.key.fill(0);
      current?.recoveryKey.fill(0);
      return null;
    });
    clearClipboard();
    setMasked(false);
    setStep(null);
    setEntry('');
    setProgress('');
  }, [clearClipboard]);

  useEffect(() => {
    refresh().catch(() => setState(null));
  }, [refresh]);

  useEffect(() => {
    const run = runs.get(userHash);
    if (!run) return;
    let mounted = true;
    setBusy(true);
    void run.then(() => {
      if (!mounted) return;
      setBusy(false);
      refresh().catch(() => setState(null));
    });
    return () => {
      mounted = false;
    };
  }, [refresh, userHash]);

  useEffect(() => {
    const sub = AppState.addEventListener('change', (next) => {
      if (next === 'inactive' || next === 'background') setMasked(true);
    });
    return () => {
      sub.remove();
      setupRef.current?.account.key.fill(0);
      setupRef.current?.recoveryKey.fill(0);
      clearClipboard();
    };
  }, [clearClipboard]);

  // An explicit copy, cleared from the clipboard after a minute (and when the panel closes).
  const copyRecoveryKey = useCallback(async () => {
    const current = setupRef.current;
    if (!current) return;
    clearClipboard();
    await Clipboard.setStringAsync(formatRecoveryKey(current.recoveryKey));
    copied.current = true;
    clipboardTimer.current = setTimeout(clearClipboard, 60_000);
    Alert.alert('Recovery key copied', 'Paste it into your password manager now. Pryv clears the clipboard in one minute.');
  }, [clearClipboard]);

  function open(next: Step) {
    // A new recovery key uses only the recovery half of the setup.
    if (next === 'start' || next === 'recovery') setSetup(prepareAccountKeySetup());
    setStep(next);
  }

  // Only the user can say that a rollback made on another device explains the older state, so the
  // consequence is spelled out before the pin is cleared.
  function confirmRegression() {
    Alert.alert(
      'Accept the older chat storage?',
      'Only continue if you rolled back the account-key migration yourself, on another device or on this one. This device will then accept the older storage state and save chats with your wallet key again. If you did not roll back, storage may be withholding your newer chats: cancel and contact support.',
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'I rolled back', style: 'destructive', onPress: () => void acceptRegression() },
      ]
    );
  }

  async function acceptRegression() {
    await deviceKeyStore.savePin(userHash, null);
    invalidateChatKeyring(userHash);
    await refresh().catch(() => null);
  }

  // A rollback this device started in an earlier session resumes only once the user confirms it.
  // Declining abandons it: its token is deleted.
  const confirmResume = (startedAt: number) =>
    new Promise<boolean>((resolve) => {
      Alert.alert(
        'Resume the pending rollback?',
        `A rollback this device started on ${new Date(startedAt).toLocaleString()} is still pending. Resume it, or abandon it and start over later.`,
        [
          { text: 'Abandon', style: 'destructive', onPress: () => resolve(false) },
          { text: 'Resume', onPress: () => resolve(true) },
        ],
        { cancelable: false }
      );
    });

  async function confirm() {
    if (!step || !state || runs.has(userHash)) return;
    let finished = () => {};
    runs.set(userHash, new Promise((resolve) => { finished = resolve; }));
    setBusy(true);
    // Unlocking, and resuming or rolling back without this device's account key, need the
    // recovery key. Its bytes are zeroed once the step ends.
    let recoveryKey: Uint8Array | null = null;
    try {
      if (step === 'unlock' || ((step === 'resume' || step === 'rollback') && locked)) recoveryKey = parseRecoveryKey(entry);
      const runner = {
        userHash,
        // Long migrations meet the per-wallet rate limit: show the wait, then resume by themselves.
        transport: accountKeyTransport(identity, {
          onRateLimited: (seconds) => setProgress(`Waiting ${seconds} s for the signing rate limit, then resuming…`),
        }),
        walletWrapKey: walletWrapKeyFor(identity),
        deviceStore: deviceKeyStore,
        recoveryKey,
        onProgress: ({ done, total }: { done: number; total: number }) => setProgress(`Converted ${done} of ${total}`),
        onWarning: (message: string) => Alert.alert('Account key', message),
        rollbackTokens,
      };
      if (step === 'start' || step === 'resume') {
        await migrateToAccountKey({ ...runner, setup, confirmation: entry });
      } else if (step === 'rollback') {
        try {
          await runOwnRollback(userHash, false, () => rollbackAccountKeyMigration(runner));
        } catch (error) {
          if (!(error instanceof RollbackResumeRequiredError)) throw error;
          if (!(await confirmResume(error.startedAt))) {
            await cancelRollback(userHash, rollbackTokens);
            throw new Error('The pending rollback was abandoned. Roll back again to start a new one.');
          }
          await runOwnRollback(userHash, true, () => rollbackAccountKeyMigration({ ...runner, resumeConfirmed: true }));
        }
      } else if (step === 'retire') {
        await retireWalletKey({ ...runner, recoveryKey: entry });
      } else if (step === 'recovery') {
        if (!setup) throw new Error('Create the recovery key again.');
        await replaceRecoveryKey({ ...runner, recoveryKey: setup.recoveryKey, confirmation: entry });
      } else if (state.manifest && recoveryKey) {
        const account = await unlockAccountKey({
          userHash,
          manifest: state.manifest,
          deviceStore: deviceKeyStore,
          recoveryKey,
          onWarning: runner.onWarning,
        });
        rememberAccountKey(userHash, account);
      }
      close();
      onChanged?.();
    } catch (error) {
      Alert.alert('Account key', error instanceof Error ? error.message : 'Account key update failed.');
    } finally {
      recoveryKey?.fill(0);
      invalidateChatKeyring(userHash);
      runs.delete(userHash);
      finished();
      setBusy(false);
      await refresh().catch(() => null);
    }
  }

  if (regressed) {
    return (
      <View style={styles.section}>
        <Text style={[styles.title, { color: text }]}>Account key</Text>
        <Text style={{ color: text }}>
          Chat storage reports an older state than this device has seen, so nothing is saved. Accept only if you rolled back the migration yourself, on another device or on this one.
        </Text>
        <TouchableOpacity onPress={confirmRegression}>
          <Text style={{ color: accent }}>I rolled back the migration</Text>
        </TouchableOpacity>
      </View>
    );
  }
  if (!state) return null;
  const epoch = state.storageEpoch;
  const needsEntry = step === 'start' || step === 'recovery' || step === 'retire' || step === 'unlock' || ((step === 'resume' || step === 'rollback') && locked);
  const actions: [Step, string][] = [
    ...(epoch === 'legacy' ? [(ownRollback ? ['rollback', 'Finish rollback'] : ['start', 'Move chats to an account key']) as [Step, string]] : []),
    ...(locked ? [['unlock', 'Unlock with recovery key'] as [Step, string]] : []),
    ...(!locked && (epoch === 'committed' || epoch === 'retired') ? [['recovery', 'Create a new recovery key'] as [Step, string]] : []),
    ...(epoch === 'migrating' ? [['resume', 'Resume migration'] as [Step, string]] : []),
    ...(epoch === 'migrating' || epoch === 'committed' ? [['rollback', ownRollback ? 'Resume rollback' : 'Roll back'] as [Step, string]] : []),
    ...(epoch === 'committed' || state.manifest?.cleanupPending
      ? [['retire', epoch === 'committed' ? 'Retire device key' : 'Finish retiring the device key'] as [Step, string]]
      : []),
  ];
  return (
    <View style={styles.section}>
      <Text style={[styles.title, { color: text }]}>Account key</Text>
      <Text style={{ color: text }}>{DESCRIPTIONS[epoch]}</Text>
      {!step && busy && <Text style={{ color: text }}>Still working on your chats. Keep Pryv open until this is done.</Text>}
      {!step && !busy && actions.map(([next, label]) => (
        <TouchableOpacity key={next} onPress={() => open(next)}>
          <Text style={{ color: accent }}>{label}</Text>
        </TouchableOpacity>
      ))}
      {step && (
        <View style={styles.section}>
          <Text style={[styles.title, { color: text }]}>{STEPS[step].title}</Text>
          <Text style={{ color: text }}>{STEPS[step].text}</Text>
          {setup && (masked ? (
            <TouchableOpacity onPress={() => setMasked(false)}>
              <Text style={{ color: accent }}>Show recovery key</Text>
            </TouchableOpacity>
          ) : (
            <>
              <Text style={{ color: text }}>{formatRecoveryKey(setup.recoveryKey)}</Text>
              <TouchableOpacity onPress={() => void copyRecoveryKey()}>
                <Text style={{ color: accent }}>Copy recovery key</Text>
              </TouchableOpacity>
            </>
          ))}
          {needsEntry && (
            <TextInput value={entry} onChangeText={setEntry} autoCapitalize="none" autoCorrect={false} secureTextEntry
              accessibilityLabel="Recovery key" placeholder={setup ? 'Type the recovery key again' : 'Recovery key'}
              style={[styles.input, { color: text, borderColor: text }]} />
          )}
          {progress ? <Text style={{ color: text }}>{progress}</Text> : null}
          <TouchableOpacity disabled={busy || (needsEntry && !entry.trim())} onPress={confirm}>
            <Text style={{ color: accent }}>{busy ? 'Working…' : STEPS[step].action}</Text>
          </TouchableOpacity>
          <TouchableOpacity disabled={busy} onPress={close}>
            <Text style={{ color: text }}>Cancel</Text>
          </TouchableOpacity>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  section: { gap: 10, paddingHorizontal: 16, paddingVertical: 12 },
  title: { fontWeight: '600' },
  input: { borderWidth: 1, borderRadius: 8, padding: 10 },
});
