import 'react-native';

declare module 'react-native' {
  interface TextProps {
    onMouseEnter?: (event: any) => void;
    onMouseLeave?: (event: any) => void;
  }
}


