# Theme Switching Feature

## Overview

The app now supports manual light/dark mode switching with three theme options:
- **Light Mode** - Always use light theme
- **Dark Mode** - Always use dark theme  
- **System** - Follow device system settings (default)

## Features Added

### 1. Quick Theme Toggle (Chat Header)
- A sun/moon icon button in the chat page header for quick theme switching
- Toggles between light and dark modes
- Located next to the settings button in the header

### 2. Full Theme Control (Settings Page)
- Navigate to Settings → Preferences → Theme
- Opens a modal with three options:
  - Light (sun icon)
  - Dark (moon icon)
  - System (monitor icon)
- Current selection is indicated with a checkmark
- Theme preference is saved persistently using AsyncStorage

### 3. Settings Button
- Already present on the chat page header (gear icon)
- Navigates to the manage/settings screen
- Provides access to account, subscription, and preference settings

## Technical Implementation

### New Components & Files

#### ThemeProvider (`providers/ThemeProvider.tsx`)
- Context provider managing theme state globally
- Supports three modes: `light`, `dark`, `system`
- Persists user preference to AsyncStorage
- Automatically applies system theme when in "system" mode

#### New Icons (`components/icons.tsx`)
- `SunIcon` - Represents light mode
- `MoonIcon` - Represents dark mode
- `MonitorIcon` - Represents system theme

### Modified Files

#### App Layout (`app/_layout.tsx`)
- Wrapped app with `ThemeProvider`
- Updated navigation theme provider to use theme context
- Dynamic StatusBar styling based on theme

#### Theme Hook (`hooks/useThemeColor.ts`)
- Updated to use `ThemeProvider` context instead of system color scheme
- Ensures consistent theme throughout the app

#### Chat Screen (`app/chat.tsx`)
- Added theme toggle button to header
- Shows sun icon in dark mode, moon icon in light mode
- Quick toggle between light and dark

#### Manage Screen (`app/manage.tsx`)
- Interactive theme preference selector
- Modal UI for choosing between light/dark/system
- Visual indicators (icons and checkmarks) for current selection

#### Login Screen (`app/login.tsx`)
- Updated to use theme context for consistency

## Usage

### For Users

**Quick Toggle:**
1. Tap the sun/moon icon in the chat header to switch between light and dark modes

**Full Control:**
1. Tap the settings icon (gear) in the chat header
2. Scroll to "Preferences" section
3. Tap "Theme" 
4. Select your preferred theme option
5. Your choice is automatically saved

### For Developers

**Using Theme in Components:**

```tsx
import { useTheme } from '@/providers/ThemeProvider';

function MyComponent() {
  const { themeMode, colorScheme, setThemeMode } = useTheme();
  
  // themeMode: 'light' | 'dark' | 'system'
  // colorScheme: 'light' | 'dark' (resolved from themeMode)
  // setThemeMode: function to change theme
  
  return (
    <View>
      <Text>Current theme mode: {themeMode}</Text>
      <Text>Actual color scheme: {colorScheme}</Text>
    </View>
  );
}
```

**Using Theme Colors:**

```tsx
import { useThemeColor } from '@/hooks/useThemeColor';

function MyComponent() {
  const backgroundColor = useThemeColor({}, 'background');
  const textColor = useThemeColor({}, 'text');
  
  return (
    <View style={{ backgroundColor }}>
      <Text style={{ color: textColor }}>Themed content</Text>
    </View>
  );
}
```

## Theme Colors

The app uses a comprehensive color system defined in `constants/Colors.ts`:

**Light Mode:**
- Background: `#FFFFFF`
- Text: `#0F0F0F`
- Brand Blue: `#87CEEE`

**Dark Mode:**
- Background: `#09090B`
- Text: `#FAFAFA`
- Brand Blue: `#87CEEE`

See `constants/Colors.ts` for the complete color palette.

## Storage

Theme preference is stored in AsyncStorage with key:
```
@pryv_theme_mode
```

This ensures the user's preference persists across app restarts.

