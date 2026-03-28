/**
 * Icon Components
 * SVG icons matching the Pryv web application design
 */

import React from 'react';
import Svg, { Path, Circle, Rect, Line } from 'react-native-svg';

export interface IconProps {
  size?: number;
  color?: string;
}

export const ArrowUpIcon = ({ size = 16, color = 'currentColor' }: IconProps) => (
  <Svg height={size} width={size} viewBox="0 0 16 16" fill="none">
    <Path
      fillRule="evenodd"
      clipRule="evenodd"
      d="M8 3.5L3.5 8L4.56 9.06L7.25 6.37V12.5H8.75V6.37L11.44 9.06L12.5 8L8 3.5Z"
      fill={color}
    />
  </Svg>
);

export const StopIcon = ({ size = 16, color = 'currentColor' }: IconProps) => (
  <Svg height={size} width={size} viewBox="0 0 16 16" fill="none">
    <Rect x="4" y="4" width="8" height="8" rx="1" fill={color} />
  </Svg>
);

export const PaperclipIcon = ({ size = 16, color = 'currentColor' }: IconProps) => (
  <Svg height={size} width={size} viewBox="0 0 16 16" fill="none">
    <Path
      d="M13.5 7.5L7.5 13.5C6.39543 14.6046 4.60457 14.6046 3.5 13.5C2.39543 12.3954 2.39543 10.6046 3.5 9.5L9.5 3.5C10.1642 2.83579 11.2358 2.83579 11.9 3.5C12.5642 4.16421 12.5642 5.23579 11.9 5.9L6.4 11.4C6.06863 11.7314 5.53137 11.7314 5.2 11.4C4.86863 11.0686 4.86863 10.5314 5.2 10.2L10.2 5.2"
      stroke={color}
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </Svg>
);

export const XCircleIcon = ({ size = 16, color = 'currentColor' }: IconProps) => (
  <Svg height={size} width={size} viewBox="0 0 16 16" fill="none">
    <Circle cx="8" cy="8" r="6.5" stroke={color} strokeWidth="1" />
    <Path
      d="M5.5 5.5L10.5 10.5M10.5 5.5L5.5 10.5"
      stroke={color}
      strokeWidth="1.5"
      strokeLinecap="round"
    />
  </Svg>
);

export const MessageIcon = ({ size = 16, color = 'currentColor' }: IconProps) => (
  <Svg height={size} width={size} viewBox="0 0 16 16" fill="none">
    <Path
      d="M2 3C2 2.44772 2.44772 2 3 2H13C13.5523 2 14 2.44772 14 3V10C14 10.5523 13.5523 11 13 11H9L5 14V11H3C2.44772 11 2 10.5523 2 10V3Z"
      stroke={color}
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </Svg>
);

export const SparklesIcon = ({ size = 16, color = 'currentColor' }: IconProps) => (
  <Svg height={size} width={size} viewBox="0 0 16 16" fill="none">
    <Path
      d="M8 2V3M8 13V14M3 8H2M14 8H13M11.5 4.5L10.8 5.2M5.2 10.8L4.5 11.5M11.5 11.5L10.8 10.8M5.2 5.2L4.5 4.5"
      stroke={color}
      strokeWidth="1.5"
      strokeLinecap="round"
    />
    <Circle cx="8" cy="8" r="2" stroke={color} strokeWidth="1.5" />
  </Svg>
);

export const GlobeIcon = ({ size = 16, color = 'currentColor' }: IconProps) => (
  <Svg height={size} width={size} viewBox="0 0 16 16" fill="none">
    <Circle cx="8" cy="8" r="6" stroke={color} strokeWidth="1.5" />
    <Path
      d="M2 8H14M8 2C9.5 3.5 10 5.5 10 8C10 10.5 9.5 12.5 8 14M8 2C6.5 3.5 6 5.5 6 8C6 10.5 6.5 12.5 8 14"
      stroke={color}
      strokeWidth="1.5"
      strokeLinecap="round"
    />
  </Svg>
);

export const MicIcon = ({ size = 16, color = 'currentColor' }: IconProps) => (
  <Svg height={size} width={size} viewBox="0 0 16 16" fill="none">
    <Rect x="5.5" y="2" width="5" height="8" rx="2.5" stroke={color} strokeWidth="1.5" />
    <Path
      d="M3.5 7.5C3.5 10 5.3 11.75 8 11.75C10.7 11.75 12.5 10 12.5 7.5M8 11.75V14M5.5 14H10.5"
      stroke={color}
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </Svg>
);

export const ShieldIcon = ({ size = 16, color = 'currentColor' }: IconProps) => (
  <Svg height={size} width={size} viewBox="0 0 16 16" fill="none">
    <Path
      d="M8 1.5L2.5 3.5V7.5C2.5 10.8 4.83 13.74 8 14.5C11.17 13.74 13.5 10.8 13.5 7.5V3.5L8 1.5Z"
      stroke={color}
      strokeWidth="1.5"
      strokeLinejoin="round"
    />
    <Path
      d="M8 4.5V10.5"
      stroke={color}
      strokeWidth="1.5"
      strokeLinecap="round"
    />
    <Path
      d="M5.5 7.5H10.5"
      stroke={color}
      strokeWidth="1.5"
      strokeLinecap="round"
    />
  </Svg>
);

export const LockIcon = ({ size = 16, color = 'currentColor' }: IconProps) => (
  <Svg height={size} width={size} viewBox="0 0 16 16" fill="none">
    <Rect x="3" y="7" width="10" height="7" rx="1" stroke={color} strokeWidth="1.5" />
    <Path
      d="M5 7V5C5 3.34315 6.34315 2 8 2C9.65685 2 11 3.34315 11 5V7"
      stroke={color}
      strokeWidth="1.5"
      strokeLinecap="round"
    />
  </Svg>
);

export const EyeIcon = ({ size = 16, color = 'currentColor' }: IconProps) => (
  <Svg height={size} width={size} viewBox="0 0 16 16" fill="none">
    <Path
      d="M1 8C1 8 3.5 3 8 3C12.5 3 15 8 15 8C15 8 12.5 13 8 13C3.5 13 1 8 1 8Z"
      stroke={color}
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    <Circle cx="8" cy="8" r="2" stroke={color} strokeWidth="1.5" />
  </Svg>
);

export const ShareIcon = ({ size = 16, color = 'currentColor' }: IconProps) => (
  <Svg height={size} width={size} viewBox="0 0 16 16" fill="none">
    <Path
      d="M11 5.5L13 3.5M13 3.5L11 1.5M13 3.5H9C6.51472 3.5 4.5 5.51472 4.5 8V8.5M5 10.5L3 12.5M3 12.5L5 14.5M3 12.5H7C9.48528 12.5 11.5 10.4853 11.5 8V7.5"
      stroke={color}
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </Svg>
);

export const ThumbUpIcon = ({ size = 16, color = 'currentColor' }: IconProps) => (
  <Svg height={size} width={size} viewBox="0 0 16 16" fill="none">
    <Path
      d="M4 7V13M4 7L7 2L7.5 2.5C8 3 8 4 8 4.5L8 7M4 7H2.5C2.22386 7 2 7.22386 2 7.5V12.5C2 12.7761 2.22386 13 2.5 13H4M8 7H12.5C13.3284 7 14 7.67157 14 8.5V9C14 9.27614 13.8946 9.54193 13.7071 9.74193L11.5 12.5C11.2239 12.8881 10.7761 13 10.5 13H4"
      stroke={color}
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </Svg>
);

export const ThumbDownIcon = ({ size = 16, color = 'currentColor' }: IconProps) => (
  <Svg height={size} width={size} viewBox="0 0 16 16" fill="none">
    <Path
      d="M4 9V3M4 9L7 14L7.5 13.5C8 13 8 12 8 11.5L8 9M4 9H2.5C2.22386 9 2 8.77614 2 8.5V3.5C2 3.22386 2.22386 3 2.5 3H4M8 9H12.5C13.3284 9 14 8.32843 14 7.5V7C14 6.72386 13.8946 6.45807 13.7071 6.25807L11.5 3.5C11.2239 3.11193 10.7761 3 10.5 3H4"
      stroke={color}
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </Svg>
);

export const CopyIcon = ({ size = 16, color = 'currentColor' }: IconProps) => (
  <Svg height={size} width={size} viewBox="0 0 16 16" fill="none">
    <Rect x="5" y="5" width="9" height="9" rx="1.5" stroke={color} strokeWidth="1.5" />
    <Path
      d="M3 11H2.5C1.94772 11 1.5 10.5523 1.5 10V2.5C1.5 1.94772 1.94772 1.5 2.5 1.5H10C10.5523 1.5 11 1.94772 11 2.5V3"
      stroke={color}
      strokeWidth="1.5"
      strokeLinecap="round"
    />
  </Svg>
);

export const EditIcon = ({ size = 16, color = 'currentColor' }: IconProps) => (
  <Svg height={size} width={size} viewBox="0 0 16 16" fill="none">
    <Path
      d="M10.873 2.46004C11.2156 2.11745 11.7715 2.11745 12.1141 2.46004L13.5399 3.88586C13.8825 4.22845 13.8825 4.78436 13.5399 5.12695L6.7796 11.8873C6.64403 12.0228 6.46673 12.1078 6.27714 12.1274L3.75 12.3924L4.01502 9.86527C4.03457 9.67568 4.11954 9.49838 4.25512 9.3628L10.873 2.46004Z"
      stroke={color}
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    <Path
      d="M9.5 3.75L12.25 6.5"
      stroke={color}
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    <Path
      d="M3 14H13"
      stroke={color}
      strokeWidth="1.5"
      strokeLinecap="round"
    />
  </Svg>
);

export const PlusIcon = ({ size = 16, color = 'currentColor' }: IconProps) => (
  <Svg height={size} width={size} viewBox="0 0 16 16" fill="none">
    <Path
      d="M8 3V13M3 8H13"
      stroke={color}
      strokeWidth="1.5"
      strokeLinecap="round"
    />
  </Svg>
);

export const BotIcon = ({ size = 16, color = 'currentColor' }: IconProps) => (
  <Svg height={size} width={size} viewBox="0 0 16 16" fill="none">
    <Rect x="3" y="5" width="10" height="8" rx="2" stroke={color} strokeWidth="1.5" />
    <Circle cx="6" cy="8" r="0.75" fill={color} />
    <Circle cx="10" cy="8" r="0.75" fill={color} />
    <Path d="M8 2V5" stroke={color} strokeWidth="1.5" strokeLinecap="round" />
    <Path d="M6 11H10" stroke={color} strokeWidth="1.5" strokeLinecap="round" />
  </Svg>
);

export const UserIcon = ({ size = 16, color = 'currentColor' }: IconProps) => (
  <Svg height={size} width={size} viewBox="0 0 16 16" fill="none">
    <Circle cx="8" cy="5" r="3" stroke={color} strokeWidth="1.5" />
    <Path
      d="M2 14C2 11.2386 4.23858 9 7 9H9C11.7614 9 14 11.2386 14 14"
      stroke={color}
      strokeWidth="1.5"
      strokeLinecap="round"
    />
  </Svg>
);

export const ChevronDownIcon = ({ size = 16, color = 'currentColor' }: IconProps) => (
  <Svg height={size} width={size} viewBox="0 0 16 16" fill="none">
    <Path
      d="M4 6L8 10L12 6"
      stroke={color}
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </Svg>
);

export const SettingsIcon = ({ size = 16, color = 'currentColor' }: IconProps) => (
  <Svg height={size} width={size} viewBox="0 0 16 16" fill="none">
    <Path
      d="M6.5 1.5L6.2 2.8C5.9 2.9 5.6 3.1 5.4 3.2L4.2 2.7L2.7 4.2L3.2 5.4C3.1 5.6 2.9 5.9 2.8 6.2L1.5 6.5V9.5L2.8 9.8C2.9 10.1 3.1 10.4 3.2 10.6L2.7 11.8L4.2 13.3L5.4 12.8C5.6 12.9 5.9 13.1 6.2 13.2L6.5 14.5H9.5L9.8 13.2C10.1 13.1 10.4 12.9 10.6 12.8L11.8 13.3L13.3 11.8L12.8 10.6C12.9 10.4 13.1 10.1 13.2 9.8L14.5 9.5V6.5L13.2 6.2C13.1 5.9 12.9 5.6 12.8 5.4L13.3 4.2L11.8 2.7L10.6 3.2C10.4 3.1 10.1 2.9 9.8 2.8L9.5 1.5H6.5Z"
      stroke={color}
      strokeWidth="1.5"
      strokeLinejoin="round"
    />
    <Circle cx="8" cy="8" r="2" stroke={color} strokeWidth="1.5" />
  </Svg>
);

export const LogOutIcon = ({ size = 16, color = 'currentColor' }: IconProps) => (
  <Svg height={size} width={size} viewBox="0 0 16 16" fill="none">
    <Path
      d="M6 14H3C2.44772 14 2 13.5523 2 13V3C2 2.44772 2.44772 2 3 2H6M11 11L14 8M14 8L11 5M14 8H6"
      stroke={color}
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </Svg>
);

export const CheckIcon = ({ size = 16, color = 'currentColor' }: IconProps) => (
  <Svg height={size} width={size} viewBox="0 0 16 16" fill="none">
    <Path
      d="M3 8L6 11L13 4"
      stroke={color}
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </Svg>
);

export const ImageIcon = ({ size = 16, color = 'currentColor' }: IconProps) => (
  <Svg height={size} width={size} viewBox="0 0 16 16" fill="none">
    <Rect x="2" y="2" width="12" height="12" rx="1.5" stroke={color} strokeWidth="1.5" />
    <Circle cx="5.5" cy="5.5" r="1" fill={color} />
    <Path
      d="M14 10L11 7L7 11L5 9L2 12"
      stroke={color}
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </Svg>
);

export const FileIcon = ({ size = 16, color = 'currentColor' }: IconProps) => (
  <Svg height={size} width={size} viewBox="0 0 16 16" fill="none">
    <Path
      d="M9 2H4C3.44772 2 3 2.44772 3 3V13C3 13.5523 3.44772 14 4 14H12C12.5523 14 13 13.5523 13 13V6L9 2Z"
      stroke={color}
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    <Path d="M9 2V6H13" stroke={color} strokeWidth="1.5" strokeLinejoin="round" />
  </Svg>
);

export const SunIcon = ({ size = 16, color = 'currentColor' }: IconProps) => (
  <Svg height={size} width={size} viewBox="0 0 16 16" fill="none">
    <Circle cx="8" cy="8" r="3" stroke={color} strokeWidth="1.5" />
    <Path
      d="M8 1V2M8 14V15M15 8H14M2 8H1M12.5 3.5L11.8 4.2M4.2 11.8L3.5 12.5M12.5 12.5L11.8 11.8M4.2 4.2L3.5 3.5"
      stroke={color}
      strokeWidth="1.5"
      strokeLinecap="round"
    />
  </Svg>
);

export const MoonIcon = ({ size = 16, color = 'currentColor' }: IconProps) => (
  <Svg height={size} width={size} viewBox="0 0 16 16" fill="none">
    <Path
      d="M14 9C13.0807 9.91925 11.8274 10.5 10.4444 10.5C7.41593 10.5 5 8.08407 5 5.05556C5 3.67264 5.58075 2.41926 6.5 1.5C3.46243 1.89 1 4.53619 1 7.77778C1 11.2098 3.79021 14 7.22222 14C10.4638 14 13.11 11.5376 13.5 8.5"
      stroke={color}
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </Svg>
);

export const MonitorIcon = ({ size = 16, color = 'currentColor' }: IconProps) => (
  <Svg height={size} width={size} viewBox="0 0 16 16" fill="none">
    <Rect x="1.5" y="2.5" width="13" height="9" rx="1" stroke={color} strokeWidth="1.5" />
    <Path d="M5 14H11M8 11.5V14" stroke={color} strokeWidth="1.5" strokeLinecap="round" />
  </Svg>
);

export const MenuIcon = ({ size = 24, color = 'currentColor' }: IconProps) => (
  <Svg height={size} width={size} viewBox="0 0 24 24" fill="none">
    <Path
      d="M4 6H20M4 12H20M4 18H20"
      stroke={color}
      strokeWidth="2.5"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </Svg>
);

export const XIcon = ({ size = 16, color = 'currentColor' }: IconProps) => (
  <Svg height={size} width={size} viewBox="0 0 16 16" fill="none">
    <Path
      d="M12 4L4 12M4 4L12 12"
      stroke={color}
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </Svg>
);

export const InfoIcon = ({ size = 16, color = 'currentColor' }: IconProps) => (
  <Svg height={size} width={size} viewBox="0 0 16 16" fill="none">
    <Circle cx="8" cy="8" r="6.5" stroke={color} strokeWidth="1.25" />
    <Circle cx="8" cy="5" r="0.9" fill={color} />
    <Line
      x1="8"
      y1="7"
      x2="8"
      y2="11"
      stroke={color}
      strokeWidth="1.5"
      strokeLinecap="round"
    />
  </Svg>
);

export const PinIcon = ({
  size = 16,
  color = 'currentColor',
  filled = false,
}: IconProps & { filled?: boolean }) => (
  <Svg height={size} width={size} viewBox="0 0 16 16" fill="none">
    <Path
      d="M5 2.5H11V4.2L9.7 5.5V8L11.5 9.8V11H8.8V13.5L7.2 12V11H4.5V9.8L6.3 8V5.5L5 4.2V2.5Z"
      stroke={color}
      strokeWidth="1.2"
      strokeLinecap="round"
      strokeLinejoin="round"
      fill={filled ? color : 'none'}
    />
  </Svg>
);

export const SearchIcon = ({ size = 16, color = 'currentColor' }: IconProps) => (
  <Svg height={size} width={size} viewBox="0 0 16 16" fill="none">
    <Circle cx="7" cy="7" r="4" stroke={color} strokeWidth="1.5" />
    <Path
      d="M10 10L13 13"
      stroke={color}
      strokeWidth="1.5"
      strokeLinecap="round"
    />
  </Svg>
);

export const RefreshIcon = ({ size = 16, color = 'currentColor' }: IconProps) => (
  <Svg height={size} width={size} viewBox="0 0 16 16" fill="none">
    <Path
      d="M14 8C14 11.3137 11.3137 14 8 14C4.68629 14 2 11.3137 2 8C2 4.68629 4.68629 2 8 2C10.0504 2 11.8592 3.03648 13 4.5M13 4.5V2M13 4.5H10.5"
      stroke={color}
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </Svg>
);

export const LogoGoogle = ({ size = 24 }: IconProps) => (
  <Svg height={size} width={size} viewBox="0 0 16 16" fill="none">
    <Path
      d="M8.15991 6.54543V9.64362H12.4654C12.2763 10.64 11.709 11.4837 10.8581 12.0509L13.4544 14.0655C14.9671 12.6692 15.8399 10.6182 15.8399 8.18188C15.8399 7.61461 15.789 7.06911 15.6944 6.54552L8.15991 6.54543Z"
      fill="#4285F4"
    />
    <Path
      d="M3.6764 9.52268L3.09083 9.97093L1.01807 11.5855C2.33443 14.1963 5.03241 16 8.15966 16C10.3196 16 12.1305 15.2873 13.4542 14.0655L10.8578 12.0509C10.1451 12.5309 9.23598 12.8219 8.15966 12.8219C6.07967 12.8219 4.31245 11.4182 3.67967 9.5273L3.6764 9.52268Z"
      fill="#34A853"
    />
    <Path
      d="M1.01803 4.41455C0.472607 5.49087 0.159912 6.70543 0.159912 7.99995C0.159912 9.29447 0.472607 10.509 1.01803 11.5854C1.01803 11.5926 3.6799 9.51991 3.6799 9.51991C3.5199 9.03991 3.42532 8.53085 3.42532 7.99987C3.42532 7.46889 3.5199 6.95983 3.6799 6.47983L1.01803 4.41455Z"
      fill="#FBBC05"
    />
    <Path
      d="M8.15982 3.18545C9.33802 3.18545 10.3853 3.59271 11.2216 4.37818L13.5125 2.0873C12.1234 0.792777 10.3199 0 8.15982 0C5.03257 0 2.33443 1.79636 1.01807 4.41455L3.67985 6.48001C4.31254 4.58908 6.07983 3.18545 8.15982 3.18545Z"
      fill="#EA4335"
    />
  </Svg>
);

export const LogoApple = ({ size = 24, color = '#959595' }: IconProps) => (
  <Svg height={size} width={size} viewBox="0 0 24 24" fill="none">
    <Path
      d="M15.769 0C15.822 0 15.875 0 15.931 0C16.061 1.606 15.448 2.806 14.703 3.675C13.972 4.538 12.971 5.375 11.352 5.248C11.244 3.665 11.858 2.554 12.602 1.687C13.292 0.879 14.557 0.16 15.769 0Z"
      fill={color}
    />
    <Path
      d="M20.67 16.716C20.67 16.732 20.67 16.746 20.67 16.761C20.215 18.139 19.566 19.32 18.774 20.416C18.051 21.411 17.165 22.75 15.583 22.75C14.216 22.75 13.308 21.871 11.907 21.847C10.425 21.823 9.61 22.582 8.255 22.773C8.1 22.773 7.945 22.773 7.793 22.773C6.798 22.629 5.995 21.841 5.41 21.131C3.685 19.033 2.352 16.323 2.104 12.855C2.104 12.515 2.104 12.176 2.104 11.836C2.209 9.354 3.415 7.336 5.018 6.358C5.864 5.838 7.027 5.395 8.322 5.593C8.877 5.679 9.444 5.869 9.941 6.057C10.412 6.238 11.001 6.559 11.559 6.542C11.937 6.531 12.313 6.334 12.694 6.195C13.81 5.792 14.904 5.33 16.346 5.547C18.079 5.809 19.309 6.579 20.069 7.767C18.603 8.7 17.444 10.106 17.642 12.507C17.818 14.688 19.086 15.964 20.67 16.716Z"
      fill={color}
    />
  </Svg>
);

export const LogoFacebook = ({ size = 24 }: IconProps) => (
  <Svg height={size} width={size} viewBox="0 0 40 40" fill="none">
    <Circle cx="20" cy="20" r="20" fill="#1877F2" />
    <Path
      d="M27.8 25.6L28.7 20H23.4V16.1C23.4 14.5 24 13.3 26.4 13.3H29V8.2C27.6 8 26 7.8 24.6 7.8C20 7.8 16.8 10.6 16.8 15.6V20H11.8V25.6H16.8V39.7C17.9 39.9 18.9 40 20.1 40C21.2 40 22.3 39.9 23.4 39.7V25.6H27.8Z"
      fill="#FFFFFF"
    />
  </Svg>
);

export const LogoX = ({ size = 24, color = 'currentColor' }: IconProps) => (
  <Svg height={size} width={size} viewBox="0 0 16 16" fill="none">
    <Path
      d="M2 1.5H5.2L9.03 6.24L13.3 1.5H14L9.77 6.01L14.5 13.5H11.3L7.88 8.69L3.3 13.5H2.6L6.97 8.83L2 1.5ZM11.91 12.25H12.72L4.09 2.75H3.28L11.91 12.25Z"
      fill={color}
    />
  </Svg>
);

export const LogoTelegram = ({ size = 24 }: IconProps) => (
  <Svg height={size} width={size} viewBox="0 0 16 16" fill="none">
    <Circle cx="8" cy="8" r="8" fill="#229ED9" />
    <Path
      d="M12.48 3.344C12.637 2.695 12.11 2.471 11.605 2.671L0.593 7.032C-0.016 7.277 -0.012 7.637 0.486 7.787L3.307 8.67L10.239 4.303C10.567 4.102 10.868 4.214 10.62 4.435L5.002 9.519L4.791 12.043C5.096 12.043 5.231 11.902 5.402 11.739L6.87 10.319L9.726 12.45C10.249 12.742 10.632 12.592 10.763 12.043L12.48 3.344Z"
      fill="#FFFFFF"
    />
  </Svg>
);
