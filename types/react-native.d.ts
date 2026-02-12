import 'react-native';

declare module 'react-native' {
  interface TextProps {
    onMouseEnter?: (event: any) => void;
    onMouseLeave?: (event: any) => void;
  }
}

declare module 'whisper.rn' {
  export function initWhisper(options: { filePath: string }): Promise<any>;
}

declare module '@huggingface/transformers' {
  export const env: any;
  export function pipeline(task: string, model: string, options?: Record<string, unknown>): Promise<any>;
}

declare module 'expo-av' {
  export const Audio: any;
}

