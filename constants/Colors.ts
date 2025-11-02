/**
 * Pryv Brand Colors and Design System
 * Replicates the web application's color scheme
 */

// Brand Colors
export const BrandColors = {
  black: '#000000',
  white: '#F4F7FF',
  blue: {
    100: '#F2F9FF',
    200: '#E0F1FF',
    300: '#D0E7F9',
    400: '#B8E3E8',
    500: '#87CEEE',
    600: '#76CFF8',
  },
};

export const Colors = {
  light: {
    // Primary text and backgrounds
    text: '#0F0F0F',           // foreground
    textSecondary: '#71717A',   // secondary text
    subtext: '#71717A',         // muted-foreground
    textInverted: '#FAFAFA',
    background: '#FFFFFF',
    inputBackground: '#F5F5F5', // input field background
    hover: '#F5F5F5',           // hover/active state
    
    // Brand colors
    primary: '#0F0F0F',
    primaryForeground: '#FAFAFA',
    
    // Secondary colors
    secondary: '#F5F5F5',
    secondaryForeground: '#0F0F0F',
    
    // Muted colors
    muted: '#F5F5F5',
    mutedForeground: '#71717A',
    
    // Accent colors
    accent: '#F5F5F5',
    accentForeground: '#0F0F0F',
    
    // Destructive colors
    destructive: '#EF4444',
    destructiveForeground: '#FAFAFA',
    
    // Border and input
    border: '#E5E5E5',
    input: '#E5E5E5',
    ring: '#0F0F0F',
    
    // Card
    card: '#FFFFFF',
    cardForeground: '#0F0F0F',
    
    // Popover
    popover: '#FFFFFF',
    popoverForeground: '#0F0F0F',
    
    // Brand blues
    brandBlue: BrandColors.blue[500],
    brandBlueLight: BrandColors.blue[200],
    
    // Legacy support
    tint: BrandColors.blue[500],
    icon: '#71717A',
    tabIconDefault: '#71717A',
    tabIconSelected: BrandColors.blue[500],
  },
  dark: {
    // Primary text and backgrounds
    text: '#FAFAFA',
    textSecondary: '#A1A1AA',   // secondary text
    subtext: '#A1A1AA',
    textInverted: '#0F0F0F',
    background: '#09090B',
    inputBackground: '#18181B',  // input field background (lighter than bg)
    hover: '#18181B',            // hover/active state (lighter than bg)
    
    // Primary colors
    primary: '#FAFAFA',
    primaryForeground: '#18181B',
    
    // Secondary colors
    secondary: '#27272A',
    secondaryForeground: '#FAFAFA',
    
    // Muted colors
    muted: '#27272A',
    mutedForeground: '#A1A1AA',
    
    // Accent colors
    accent: '#27272A',
    accentForeground: '#FAFAFA',
    
    // Destructive colors
    destructive: '#7F1D1D',
    destructiveForeground: '#FAFAFA',
    
    // Border and input
    border: '#27272A',
    input: '#27272A',
    ring: '#D4D4D8',
    
    // Card
    card: '#09090B',
    cardForeground: '#FAFAFA',
    
    // Popover
    popover: '#09090B',
    popoverForeground: '#FAFAFA',
    
    // Brand blues
    brandBlue: BrandColors.blue[500],
    brandBlueLight: BrandColors.blue[400],
    
    // Legacy support
    tint: BrandColors.blue[500],
    icon: '#A1A1AA',
    tabIconDefault: '#A1A1AA',
    tabIconSelected: BrandColors.blue[500],
  },
};
