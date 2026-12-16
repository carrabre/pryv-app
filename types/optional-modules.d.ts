declare module 'whisper.rn' {
  export function initWhisper(options: { filePath: string }): Promise<unknown>;
}

declare module 'expo-av' {
  export const Audio: unknown;
}
