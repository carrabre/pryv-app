import { useCallback, useEffect, useRef, useState } from 'react';
import { Button, Platform, ScrollView, StyleSheet, Text } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useLocalSearchParams } from 'expo-router';
import { isLocalDevUrl, selfTestChecks, SkippedCheck } from '@/lib/devSelfTest/checks';
import { useThemeColor } from '@/hooks/useThemeColor';

type CheckResult = { name: string; ok: boolean; skipped?: boolean; ms: number; detail?: string };

// Development only. app/dev-self-test.tsx loads this screen when __DEV__ is true.
// ?harness=<url> (or EXPO_PUBLIC_SELF_TEST_HARNESS_URL) receives the JSON summary,
// ?tee=<url> (or EXPO_PUBLIC_SELF_TEST_TEE_URL) is the local TEE dev server, ?autorun=1 runs on open.
export function DevSelfTestScreen() {
  const params = useLocalSearchParams<{ harness?: string; tee?: string; autorun?: string }>();
  const harnessInput = params.harness || process.env.EXPO_PUBLIC_SELF_TEST_HARNESS_URL;
  const teeInput = params.tee || process.env.EXPO_PUBLIC_SELF_TEST_TEE_URL;
  // Results and test traffic only go to loopback, RFC 1918 and link-local hosts.
  const harness = isLocalDevUrl(harnessInput) ? harnessInput : undefined;
  const teeUrl = isLocalDevUrl(teeInput) ? teeInput : undefined;
  const refused = [harnessInput && !harness ? 'harness' : null, teeInput && !teeUrl ? 'dev TEE' : null].filter(Boolean);
  const color = useThemeColor({}, 'text');
  const backgroundColor = useThemeColor({}, 'background');
  const [results, setResults] = useState<CheckResult[]>([]);
  const [status, setStatus] = useState('Not run');
  const running = useRef(false);

  const run = useCallback(async () => {
    if (running.current) return;
    running.current = true;
    setStatus('Running');
    const startedAt = Date.now();
    const done: CheckResult[] = [];
    const context = { teeUrl, shared: new Map<string, unknown>() };
    setResults(done);
    for (const check of selfTestChecks) {
      const t0 = Date.now();
      try {
        const detail = await check.run(context);
        done.push({ name: check.name, ok: true, ms: Date.now() - t0, ...(detail ? { detail } : {}) });
      } catch (error) {
        const detail = error instanceof Error ? error.message : String(error);
        done.push(error instanceof SkippedCheck
          ? { name: check.name, ok: true, skipped: true, ms: 0, detail }
          : { name: check.name, ok: false, ms: Date.now() - t0, detail });
      }
      setResults([...done]);
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
    const failed = done.filter((result) => !result.ok).length;
    const skipped = done.filter((result) => result.skipped).length;
    const passed = done.length - failed - skipped;
    let summary = `${passed} passed, ${failed} failed, ${skipped} skipped`;
    if (harness) {
      try {
        const res = await fetch(harness, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            v: 1, platform: Platform.OS, osVersion: String(Platform.Version), startedAt,
            durationMs: Date.now() - startedAt, teeUrl: teeUrl ?? null, passed, failed, skipped, results: done,
          }),
        });
        summary += ` · harness HTTP ${res.status}`;
      } catch {
        summary += ' · harness unreachable';
      }
    }
    setStatus(summary);
    running.current = false;
  }, [harness, teeUrl]);

  useEffect(() => {
    if (params.autorun === '1') void run();
  }, [params.autorun, run]);

  return (
    <SafeAreaView style={[styles.page, { backgroundColor }]}>
      <Text style={[styles.heading, { color }]}>Development self-test</Text>
      {process.env.EXPO_PUBLIC_PRYV_SEALED_TEST_ROOT ? (
        <Text accessibilityRole="alert" style={styles.warning}>
          TEST attestation root configured. This development build does not verify a real enclave.
        </Text>
      ) : null}
      {refused.length ? (
        <Text accessibilityRole="alert" style={styles.warning}>
          Ignored {refused.join(' and ')} URL: use a loopback, RFC 1918 or link-local address.
        </Text>
      ) : null}
      <Text style={{ color }}>{harness ? `Harness: ${harness}` : 'No harness URL. Results stay on this screen.'}</Text>
      <Text style={{ color }}>{teeUrl ? `Dev TEE: ${teeUrl}` : 'No dev TEE URL. Live checks are skipped.'}</Text>
      <Button title="Run checks" onPress={() => void run()} />
      <Text accessibilityLiveRegion="polite" style={{ color }}>{status}</Text>
      <ScrollView contentContainerStyle={styles.list}>
        {results.map((result) => (
          <Text key={result.name} selectable style={{ color }}>
            {result.skipped ? 'SKIP' : result.ok ? 'PASS' : 'FAIL'} {result.name} ({result.ms} ms){result.detail ? ` · ${result.detail}` : ''}
          </Text>
        ))}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, paddingHorizontal: 20, gap: 12 },
  heading: { fontSize: 24, fontWeight: '600', marginTop: 16 },
  warning: { color: '#B42318', fontWeight: '600' },
  list: { gap: 8, paddingBottom: 24 },
});
