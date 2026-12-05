export async function saveBackup(token: string): Promise<void> {
  const url = URL.createObjectURL(new Blob([token], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = 'pryv-chat-backup.pryv.json';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
