import * as FileSystem from 'expo-file-system';

// Cache folders where expo-document-picker, expo-image-picker, expo-image-manipulator and expo-av
// leave their copies. The app reads a copy once, so what is still there is an unredacted leftover.
const FOLDERS = ['DocumentPicker', 'ImagePicker', 'ImageManipulator', 'AV', 'Audio'];

/** Deletes copies the app has read, and never a file outside its own cache. */
export async function deleteTemporaryMedia(copies: readonly { uri?: string | null }[]) {
  const cache = FileSystem.cacheDirectory;
  await Promise.all(copies.map(async ({ uri }) => {
    if (cache && uri?.startsWith(cache)) await FileSystem.deleteAsync(uri, { idempotent: true }).catch(() => {});
  }));
}

/** At launch and sign-out: deletes everything earlier sessions left. */
export async function clearTemporaryMedia() {
  const cache = FileSystem.cacheDirectory;
  if (cache) await deleteTemporaryMedia(FOLDERS.map((folder) => ({ uri: `${cache}${folder}` })));
}
