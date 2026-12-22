import { useEffect, useState } from 'react';
import { AppState, Button, FlatList, Platform, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import * as DocumentPicker from 'expo-document-picker';
import * as FileSystem from 'expo-file-system';
import { openOfflineBackup, type RecoveredArchive } from '@/lib/chat/recoveryBackup';
import { useThemeColor } from '@/hooks/useThemeColor';

export default function RecoveryScreen({ onClose }: { onClose?: () => void } = {}) {
  const router = useRouter();
  const color = useThemeColor({}, 'text');
  const backgroundColor = useThemeColor({}, 'background');
  const [file, setFile] = useState<{ name: string; text: string } | null>(null);
  const [key, setKey] = useState('');
  const [error, setError] = useState('');
  const [archive, setArchive] = useState<RecoveredArchive | null>(null);
  const [chatId, setChatId] = useState<string | null>(null);

  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'background') {
        setKey('');
        setArchive(null);
        setChatId(null);
      }
    });
    return () => sub.remove();
  }, []);

  async function selectFile() {
    setError('');
    try {
      const result = await DocumentPicker.getDocumentAsync({ copyToCacheDirectory: true });
      if (result.canceled) return;
      const asset = result.assets[0];
      let text: string;
      if (Platform.OS === 'web' && asset.file) {
        text = await asset.file.text();
      } else {
        if (!asset.uri.startsWith('file://')) throw new Error('Expected local file.');
        text = await FileSystem.readAsStringAsync(asset.uri);
      }
      setFile({ name: asset.name, text });
    } catch {
      setError('Unable to read this file. Choose a local copy of your encrypted backup.');
    }
  }

  function unlock() {
    if (!file) return;
    try {
      const opened = openOfflineBackup(file.text, key);
      setArchive(opened);
      setKey('');
      setFile(null);
      setError('');
    } catch {
      setError('Unable to open the backup. Check the file and its recovery key.');
    }
  }

  const chat = archive?.chats.find((item) => item.chatId === chatId);
  return (
    <SafeAreaView style={[styles.page, { backgroundColor }]}>
      <Button title={chat ? 'Back to archive' : 'Close'} onPress={() => {
        if (chat) setChatId(null);
        else if (onClose) onClose();
        else if (router.canGoBack()) router.back();
        else router.replace('/');
      }} />
      <Text style={[styles.heading, { color }]}>Offline recovery</Text>
      {!archive ? (
        <View style={styles.form}>
          <Text style={{ color }}>Choose a Pryv backup and enter the recovery key saved with it.</Text>
          <Button title={file ? 'Choose another file' : 'Choose backup file'} onPress={selectFile} />
          {file && <Text style={{ color }}>{file.name}</Text>}
          <TextInput value={key} onChangeText={setKey} autoCapitalize="none" autoCorrect={false}
            secureTextEntry accessibilityLabel="Recovery key" placeholder="Recovery key"
            style={[styles.input, { color, borderColor: color }]} />
          <Button title="Open backup" disabled={!file || !key.trim()} onPress={unlock} />
          {error ? <Text accessibilityRole="alert" style={{ color }}>{error}</Text> : null}
        </View>
      ) : chat ? (
        <ScrollView contentContainerStyle={styles.form}>
          {chat.messages.map((message) => (
            <View key={message.id}>
              <Text style={[styles.role, { color }]}>{message.role}</Text>
              <Text selectable style={{ color }}>{message.content}</Text>
            </View>
          ))}
        </ScrollView>
      ) : (
        <FlatList data={archive.history.items} keyExtractor={(item) => item.id}
          ListHeaderComponent={<Text style={{ color }}>Recovered {archive.chats.length} chats · {archive.account}
            {archive.restoreCode ? `\nRestore code ${archive.restoreCode}` : ''}
          </Text>}
          renderItem={({ item }) => <Button title={item.title || 'Untitled chat'} onPress={() => setChatId(item.id)} />} />
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, paddingHorizontal: 20 },
  heading: { fontSize: 24, fontWeight: '600', marginVertical: 16 },
  form: { gap: 14, paddingBottom: 24 },
  input: { borderWidth: 1, borderRadius: 8, padding: 10 },
  role: { fontWeight: '600', marginBottom: 4 },
});
