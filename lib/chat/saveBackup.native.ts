import * as FileSystem from 'expo-file-system';
import { Platform, Share } from 'react-native';

export async function saveBackup(token: string): Promise<void> {
  const name = 'pryv-chat-backup-' + Date.now() + '.pryv.json';
  if (Platform.OS === 'android') {
    const storage = FileSystem.StorageAccessFramework;
    const permission = await storage.requestDirectoryPermissionsAsync();
    if (!permission.granted) throw new Error('Choose a folder to save the backup.');
    const uri = await storage.createFileAsync(permission.directoryUri, name, 'application/json');
    await storage.writeAsStringAsync(uri, token);
    return;
  }
  if (!FileSystem.cacheDirectory) throw new Error('Local file storage is unavailable.');
  const uri = FileSystem.cacheDirectory + name;
  try {
    await FileSystem.writeAsStringAsync(uri, token);
    await Share.share({ url: uri, title: 'Save encrypted backup' });
  } finally {
    await FileSystem.deleteAsync(uri, { idempotent: true });
  }
}
