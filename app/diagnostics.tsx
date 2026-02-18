import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  SafeAreaView,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
  Switch,
  Platform,
} from 'react-native';
import { useRouter } from 'expo-router';
import * as Clipboard from 'expo-clipboard';
import Toast from 'react-native-toast-message';
import { useThemeColor } from '@/hooks/useThemeColor';
import { hapticLight } from '@/utils/haptics';
import {
  DIAGNOSTICS_ENABLED,
  diagClear,
  diagGetEvents,
  diagGetSettings,
  diagSetSettings,
  diagSubscribe,
  type DiagSettings,
} from '@/utils/diagnostics';

type FilterKey = 'all' | 'chat' | 'net' | 'console' | 'errors';

const matchesFilter = (filter: FilterKey, eventType: string, data: Record<string, unknown> | undefined) => {
  const t = String(eventType || '');
  if (filter === 'all') return true;
  if (filter === 'chat') return t.startsWith('chat.');
  if (filter === 'net') return t.startsWith('ndjson.') || t.startsWith('net.') || t.startsWith('http.');
  if (filter === 'console') return t === 'console';
  if (filter === 'errors') {
    if (t.includes('error') || t.includes('failed') || t.includes('exception')) return true;
    const level = typeof data?.level === 'string' ? String(data.level) : '';
    return level === 'error' || level === 'warn';
  }
  return true;
};

const formatLine = (e: { ts: number; type: string; data?: Record<string, unknown> }) => {
  const iso = new Date(e.ts).toISOString();
  const payload = e.data ? JSON.stringify(e.data) : '';
  return `${iso} ${e.type}${payload ? ` ${payload}` : ''}`;
};

export default function DiagnosticsScreen() {
  const router = useRouter();

  const background = useThemeColor({}, 'background');
  const text = useThemeColor({}, 'text');
  const subtext = useThemeColor({}, 'subtext');
  const border = useThemeColor({}, 'border');
  const card = useThemeColor({}, 'card');
  const brandBlue = useThemeColor({}, 'brandBlue');
  const destructive = useThemeColor({}, 'destructive');

  const [events, setEvents] = useState<Array<{ ts: number; type: string; data?: Record<string, unknown> }>>([]);
  const [settings, setSettings] = useState<DiagSettings>({ verbose: false });
  const [filter, setFilter] = useState<FilterKey>('all');
  const [autoscroll, setAutoscroll] = useState(true);
  const scrollRef = useRef<ScrollView>(null);

  useEffect(() => {
    if (!DIAGNOSTICS_ENABLED) {
      return;
    }
    (async () => {
      const [loadedEvents, loadedSettings] = await Promise.all([diagGetEvents(), diagGetSettings()]);
      setEvents(loadedEvents);
      setSettings(loadedSettings);
    })();

    const unsubscribe = diagSubscribe((_next, all) => {
      setEvents(all);
    });
    return unsubscribe;
  }, []);

  useEffect(() => {
    if (!autoscroll) return;
    if (!scrollRef.current) return;
    // Let layout settle.
    const t = setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 50);
    return () => clearTimeout(t);
  }, [events, autoscroll]);

  const filtered = useMemo(() => {
    return events.filter((e) => matchesFilter(filter, e.type, e.data));
  }, [events, filter]);

  const handleCopyText = useCallback(async (title: string, value: string) => {
    try {
      await Clipboard.setStringAsync(value);
      Toast.show({
        type: 'success',
        text1: `${title} copied`,
        text2: 'Paste into support chat.',
        position: 'bottom',
        visibilityTime: 2200,
      });
    } catch {
      Toast.show({
        type: 'error',
        text1: 'Copy failed',
        text2: 'Unable to copy to clipboard.',
        position: 'bottom',
        visibilityTime: 2200,
      });
    }
  }, []);

  const handleCopyAll = useCallback(async () => {
    const header =
      `Pryv Diagnostics\n` +
      `Generated: ${new Date().toISOString()}\n` +
      `Platform: ${Platform.OS} (${Platform.Version})\n` +
      `Dev: ${String(Boolean(__DEV__))}\n` +
      `Verbose: ${String(Boolean(settings.verbose))}\n\n`;
    const body = events.map((e) => JSON.stringify(e)).join('\n');
    await handleCopyText('Diagnostics', `${header}${body}\n`);
  }, [events, handleCopyText, settings.verbose]);

  const handleCopyLast5Min = useCallback(async () => {
    const now = Date.now();
    const since = now - 5 * 60 * 1000;
    const slice = events.filter((e) => e.ts >= since);
    const header =
      `Pryv Diagnostics (last 5 min)\n` +
      `Generated: ${new Date().toISOString()}\n` +
      `Platform: ${Platform.OS} (${Platform.Version})\n` +
      `Dev: ${String(Boolean(__DEV__))}\n` +
      `Verbose: ${String(Boolean(settings.verbose))}\n\n`;
    const body = slice.map((e) => JSON.stringify(e)).join('\n');
    await handleCopyText('Last 5 min', `${header}${body}\n`);
  }, [events, handleCopyText, settings.verbose]);

  const handleClear = useCallback(async () => {
    await diagClear();
    setEvents([]);
    Toast.show({
      type: 'success',
      text1: 'Diagnostics cleared',
      position: 'bottom',
      visibilityTime: 1600,
    });
  }, []);

  const handleToggleVerbose = useCallback(
    async (nextVerbose: boolean) => {
      const next = { verbose: Boolean(nextVerbose) };
      setSettings(next);
      await diagSetSettings(next);
      Toast.show({
        type: 'success',
        text1: nextVerbose ? 'Verbose enabled' : 'Verbose disabled',
        text2: nextVerbose ? 'Temporary debugging only.' : 'Sanitized mode.',
        position: 'bottom',
        visibilityTime: 1800,
      });
    },
    []
  );

  const renderFilterButton = (key: FilterKey, label: string) => {
    const active = filter === key;
    return (
      <TouchableOpacity
        key={key}
        style={[
          styles.filterPill,
          {
            borderColor: active ? brandBlue : border,
            backgroundColor: card,
          },
        ]}
        onPress={() => {
          hapticLight();
          setFilter(key);
        }}
        activeOpacity={0.8}
      >
        <Text style={{ color: active ? brandBlue : text, fontWeight: active ? '700' : '600', fontSize: 12 }}>
          {label}
        </Text>
      </TouchableOpacity>
    );
  };

  if (!DIAGNOSTICS_ENABLED) {
    return (
      <SafeAreaView style={[styles.container, { backgroundColor: background }]}>
        <View style={[styles.header, { borderBottomColor: border }]}>
          <TouchableOpacity
            onPress={() => {
              hapticLight();
              router.back();
            }}
          >
            <Text style={[styles.backButton, { color: brandBlue }]}>← Back</Text>
          </TouchableOpacity>
          <Text style={[styles.headerTitle, { color: text }]}>Diagnostics</Text>
          <View style={{ width: 60 }} />
        </View>
        <View style={{ padding: 16 }}>
          <View style={[styles.empty, { borderColor: border, backgroundColor: card }]}>
            <Text style={{ color: text, fontWeight: '600' }}>Diagnostics disabled</Text>
            <Text style={{ color: subtext, marginTop: 6 }}>
              This build has diagnostics export turned off for privacy.
            </Text>
          </View>
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={[styles.container, { backgroundColor: background }]}>
      <View style={[styles.header, { borderBottomColor: border }]}>
        <TouchableOpacity
          onPress={() => {
            hapticLight();
            router.back();
          }}
        >
          <Text style={[styles.backButton, { color: brandBlue }]}>← Back</Text>
        </TouchableOpacity>
        <Text style={[styles.headerTitle, { color: text }]}>Diagnostics</Text>
        <View style={{ width: 60 }} />
      </View>

      <View style={[styles.controls, { borderBottomColor: border }]}>
        <View style={styles.row}>
          <Text style={[styles.label, { color: text }]}>Verbose</Text>
          <Switch
            value={Boolean(settings.verbose)}
            onValueChange={(v) => {
              hapticLight();
              void handleToggleVerbose(v);
            }}
          />
        </View>
        <Text style={[styles.helper, { color: subtext }]}>
          Default is sanitized (no prompt text / no PII). Verbose is for temporary debugging and still drops large blobs.
        </Text>

        <View style={styles.rowWrap}>
          {renderFilterButton('all', 'All')}
          {renderFilterButton('chat', 'Chat')}
          {renderFilterButton('net', 'Network')}
          {renderFilterButton('console', 'Console')}
          {renderFilterButton('errors', 'Errors')}
        </View>

        <View style={styles.actionsRow}>
          <TouchableOpacity
            style={[styles.actionButton, { borderColor: brandBlue, backgroundColor: card }]}
            onPress={() => {
              hapticLight();
              void handleCopyAll();
            }}
          >
            <Text style={[styles.actionText, { color: brandBlue }]}>Copy all</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.actionButton, { borderColor: border, backgroundColor: card }]}
            onPress={() => {
              hapticLight();
              void handleCopyLast5Min();
            }}
          >
            <Text style={[styles.actionText, { color: text }]}>Copy last 5 min</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.actionButton, { borderColor: destructive, backgroundColor: card }]}
            onPress={() => {
              hapticLight();
              void handleClear();
            }}
          >
            <Text style={[styles.actionText, { color: destructive }]}>Clear</Text>
          </TouchableOpacity>
        </View>

        <View style={styles.row}>
          <Text style={[styles.count, { color: subtext }]}>
            Showing {filtered.length} / {events.length}
          </Text>
          <TouchableOpacity
            onPress={() => {
              hapticLight();
              setAutoscroll((p) => !p);
            }}
          >
            <Text style={[styles.autoscroll, { color: brandBlue }]}>
              Autoscroll: {autoscroll ? 'On' : 'Off'}
            </Text>
          </TouchableOpacity>
        </View>
      </View>

      <ScrollView
        ref={scrollRef}
        style={styles.logContainer}
        contentContainerStyle={styles.logContent}
        showsVerticalScrollIndicator={false}
      >
        {filtered.length === 0 ? (
          <View style={[styles.empty, { borderColor: border, backgroundColor: card }]}>
            <Text style={{ color: text, fontWeight: '600' }}>No logs yet</Text>
            <Text style={{ color: subtext, marginTop: 6 }}>
              Reproduce the issue (send a prompt, background the app, return). Then copy the diagnostics.
            </Text>
          </View>
        ) : (
          filtered.map((e, idx) => (
            <Text
              key={`${e.ts}-${idx}-${e.type}`}
              selectable
              style={[styles.logLine, { color: text }]}
            >
              {formatLine(e)}
            </Text>
          ))
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: 1,
  },
  backButton: { fontSize: 16, fontWeight: '500' },
  headerTitle: { fontSize: 18, fontWeight: '600' },
  controls: {
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: 1,
    gap: 10,
  },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  rowWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  label: { fontSize: 14, fontWeight: '600' },
  helper: { fontSize: 12, lineHeight: 16 },
  filterPill: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderWidth: 1,
    borderRadius: 999,
  },
  actionsRow: { flexDirection: 'row', gap: 10 },
  actionButton: {
    flex: 1,
    paddingVertical: 10,
    borderRadius: 10,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  actionText: { fontSize: 13, fontWeight: '700' },
  count: { fontSize: 12 },
  autoscroll: { fontSize: 12, fontWeight: '700' },
  logContainer: { flex: 1 },
  logContent: { padding: 16, paddingBottom: 40, gap: 6 },
  logLine: { fontSize: 12, lineHeight: 16 },
  empty: {
    borderWidth: 1,
    borderRadius: 12,
    padding: 14,
  },
});
