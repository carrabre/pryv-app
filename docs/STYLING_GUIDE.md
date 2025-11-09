# PryvChat Mobile - Styling Guide

**Version:** 1.0  
**Last Updated:** November 2025

This guide documents the complete styling system for the PryvChat mobile application built with React Native and Expo. It provides design tokens, component patterns, and implementation guidelines to maintain visual consistency across iOS and Android platforms.

---

## Table of Contents

1. [Overview](#overview)
2. [Design Philosophy](#design-philosophy)
3. [Design Tokens](#design-tokens)
4. [Component Patterns](#component-patterns)
5. [Accessibility Guidelines](#accessibility-guidelines)
6. [Best Practices](#best-practices)

---

## Overview

PryvChat uses a **token-based design system** defined in `constants/Colors.ts` to ensure consistency across iOS and Android platforms. Design tokens define colors, typography, spacing, and are consumed via theme hooks.

### Key Files

| Purpose | Location |
|---------|----------|
| **Color Tokens** | `constants/Colors.ts` |
| **Theme Hook** | `hooks/useThemeColor.ts` |
| **Theme Provider** | `providers/ThemeProvider.tsx` |
| **UI Components** | `components/ui/*` |
| **Chat Components** | `components/chat/*` |
| **Icons** | `components/icons.tsx` |

---

## Design Philosophy

### Core Principles

1. **Token-Driven:** All styling references central color tokens
2. **Theme-Aware:** Automatic light/dark mode support with system preference
3. **Accessible:** Touch targets minimum 44x44 points (iOS HIG compliance)
4. **Responsive:** Adapts to different screen sizes and orientations
5. **Consistent:** Same visual language across iOS and Android
6. **Performant:** StyleSheet.create for optimized rendering

### Design Language

- **Modern & Clean:** Minimal interface focused on content
- **Refined Spacing:** Consistent 8px grid rhythm
- **Smooth Interactions:** Haptic feedback on all user actions
- **Brand Colors:** Pryv blue (#87CEEE) as primary accent

---

## Design Tokens

### Color System

#### Token Structure

Colors are defined in `constants/Colors.ts` with separate light and dark mode palettes:

```typescript
export const Colors = {
  light: {
    text: '#0F0F0F',
    textSecondary: '#71717A',
    background: '#FFFFFF',
    border: '#E5E5E5',
    // ... more tokens
  },
  dark: {
    text: '#FAFAFA',
    textSecondary: '#A1A1AA',
    background: '#09090B',
    border: '#27272A',
    // ... more tokens
  },
};
```

#### Color Token Reference

| Token | Light Mode | Dark Mode | Usage |
|-------|------------|-----------|-------|
| **text** | `#0F0F0F` | `#FAFAFA` | Primary text color |
| **textSecondary** | `#71717A` | `#A1A1AA` | Secondary/muted text |
| **textInverted** | `#FAFAFA` | `#0F0F0F` | Inverted text (on buttons) |
| **background** | `#FFFFFF` | `#09090B` | Main background |
| **inputBackground** | `#F5F5F5` | `#18181B` | Input field backgrounds |
| **hover** | `#F5F5F5` | `#18181B` | Hover/active states |
| **border** | `#E5E5E5` | `#27272A` | Borders and dividers |
| **primary** | `#0F0F0F` | `#FAFAFA` | Primary action color |
| **primaryForeground** | `#FAFAFA` | `#18181B` | Text on primary |
| **destructive** | `#EF4444` | `#7F1D1D` | Error/delete actions |
| **destructiveForeground** | `#FAFAFA` | `#FAFAFA` | Text on destructive |
| **brandBlue** | `#87CEEE` | `#87CEEE` | Pryv brand accent |
| **brandBlueLight** | `#E0F1FF` | `#B8E3E8` | Light brand accent |

#### Brand Colors

Special Pryv brand colors defined in `BrandColors`:

```typescript
export const BrandColors = {
  black: '#000000',
  white: '#F4F7FF',
  blue: {
    100: '#F2F9FF',
    200: '#E0F1FF',
    300: '#D0E7F9',
    400: '#B8E3E8',
    500: '#87CEEE',  // Primary brand blue
    600: '#76CFF8',
  },
};
```

**Usage:**
- Beta badges: `BrandColors.blue[500]`
- Highlighted elements: `BrandColors.blue[200]`
- User message bubbles: `BrandColors.blue[500]`

#### Accessing Colors

Use the `useThemeColor` hook to access theme-aware colors:

```typescript
import { useThemeColor } from '@/hooks/useThemeColor';

function MyComponent() {
  const textColor = useThemeColor({}, 'text');
  const backgroundColor = useThemeColor({}, 'background');
  const borderColor = useThemeColor({}, 'border');
  
  return (
    <View style={{ backgroundColor }}>
      <Text style={{ color: textColor }}>Hello</Text>
    </View>
  );
}
```

### Typography

#### Font System

The app uses system fonts for optimal native rendering:

- **iOS:** SF Pro (system default)
- **Android:** Roboto (system default)
- **Monospace:** SpaceMono (for code blocks)

**Font Loading:**
```typescript
// In app/_layout.tsx
const [loaded] = useFonts({
  SpaceMono: require('../assets/fonts/SpaceMono-Regular.ttf'),
});
```

#### Type Scale

Standard font sizes used throughout the app:

| Size Name | Pixels | Usage |
|-----------|--------|-------|
| **xs** | 10px | Beta badge, tiny labels |
| **sm** | 12px | Search results count, hints |
| **base** | 14px | Body text, input fields |
| **md** | 16px | Primary text, button labels |
| **lg** | 18px | Subheadings |
| **xl** | 20px | Section headers (e.g., "Chat History") |
| **2xl** | 24px | Page titles |
| **3xl** | 32px | Large headings (unused currently) |

#### Font Weights

| Weight | Value | Usage |
|--------|-------|-------|
| **Regular** | `'400'` | Body text |
| **Medium** | `'500'` | Slightly emphasized text |
| **Semibold** | `'600'` | Buttons, subheadings |
| **Bold** | `'700'` | Headings, important text |

#### Typography Examples

```typescript
// Heading
<Text style={{
  fontSize: 20,
  fontWeight: '600',
  color: textColor,
}}>
  Chat History
</Text>

// Body text
<Text style={{
  fontSize: 14,
  fontWeight: '400',
  color: textColor,
}}>
  Regular content
</Text>

// Secondary text
<Text style={{
  fontSize: 12,
  fontWeight: '500',
  color: textSecondaryColor,
}}>
  Hint or metadata
</Text>

// Code/monospace
<Text style={{
  fontSize: 14,
  fontFamily: 'SpaceMono',
  color: textColor,
}}>
  const code = true;
</Text>
```

### Spacing

#### Spacing Scale (8px Grid)

All spacing uses multiples of 4px/8px for visual rhythm:

| Token | Pixels | Usage |
|-------|--------|-------|
| **2** | 2px | Minimal spacing (badge padding) |
| **4** | 4px | Tight spacing (icon gaps) |
| **6** | 6px | Small spacing (icon button padding) |
| **8** | 8px | Standard gap |
| **12** | 12px | Medium spacing |
| **16** | 16px | Default padding (most containers) |
| **24** | 24px | Large spacing (section separation) |
| **32** | 32px | Extra large spacing |

**Usage Examples:**
```typescript
// Container padding
paddingHorizontal: 16,
paddingVertical: 12,

// Flex gap
gap: 8,

// Section margin
marginBottom: 24,
```

### Border Radius

| Token | Pixels | Usage |
|-------|--------|-------|
| **4** | 4px | Small elements (badges) |
| **6** | 6px | Buttons, inputs |
| **8** | 8px | Cards, drawers |
| **12** | 12px | Large cards |
| **20** | 20px | User message bubbles |
| **9999** | Full | Circular avatars, pills |

### Shadows & Elevation

#### iOS Shadows

```typescript
ios: {
  shadowColor: '#000',
  shadowOffset: { width: 0, height: 2 },
  shadowOpacity: 0.1,
  shadowRadius: 4,
}
```

#### Android Elevation

```typescript
android: {
  elevation: 2,
}
```

#### Shadow Levels

| Level | iOS Shadow | Android Elevation | Usage |
|-------|------------|-------------------|-------|
| **Low** | `shadowOpacity: 0.05, shadowRadius: 2` | `elevation: 1` | Subtle separation |
| **Medium** | `shadowOpacity: 0.1, shadowRadius: 4` | `elevation: 2` | Cards, inputs |
| **High** | `shadowOpacity: 0.25, shadowRadius: 8` | `elevation: 8` | Drawers, modals |

**Example:**
```typescript
const styles = StyleSheet.create({
  card: {
    ...Platform.select({
      ios: {
        shadowColor: '#000',
        shadowOffset: { width: 0, height: 1 },
        shadowOpacity: 0.1,
        shadowRadius: 2,
      },
      android: {
        elevation: 2,
      },
    }),
  },
});
```

---

## Component Patterns

### Layout Patterns

#### Container with Padding

```typescript
<View style={{
  flex: 1,
  paddingHorizontal: 16,
  paddingVertical: 24,
}}>
  {children}
</View>
```

#### Centered Content

```typescript
<View style={{
  flex: 1,
  alignItems: 'center',
  justifyContent: 'center',
}}>
  {children}
</View>
```

#### Horizontal Stack (Row)

```typescript
<View style={{
  flexDirection: 'row',
  alignItems: 'center',
  gap: 8,
}}>
  <Icon />
  <Text>Label</Text>
</View>
```

#### Vertical Stack (Column)

```typescript
<View style={{
  flexDirection: 'column',
  gap: 12,
}}>
  <Item />
  <Item />
</View>
```

### Component Implementation Guide

#### Button

**File:** `components/ui/Button.tsx`

**Variants:**
- `default` - Solid colored button
- `outline` - Bordered transparent button
- `ghost` - Minimal button (no border)
- `secondary` - Secondary action button
- `destructive` - Delete/dangerous actions

**Sizes:**
- `default` - Standard size (44px height)
- `sm` - Small size (36px height)
- `lg` - Large size (52px height)

**Usage:**
```typescript
import { Button } from '@/components/ui/Button';

<Button 
  variant="default" 
  size="default"
  onPress={handlePress}
>
  Submit
</Button>

<Button 
  variant="outline" 
  size="sm"
  onPress={handleCancel}
>
  Cancel
</Button>

<Button 
  variant="destructive"
  onPress={handleDelete}
>
  Delete
</Button>
```

**Implementation Pattern:**
```typescript
// components/ui/Button.tsx
import { Pressable, Text, StyleSheet, Platform } from 'react-native';
import { useThemeColor } from '@/hooks/useThemeColor';

export function Button({ 
  variant = 'default', 
  size = 'default', 
  onPress, 
  children,
  disabled = false,
}) {
  const textColor = useThemeColor({}, variant === 'default' ? 'primaryForeground' : 'text');
  const backgroundColor = useThemeColor({}, 'primary');
  const borderColor = useThemeColor({}, 'border');
  
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      style={({ pressed }) => [
        styles.button,
        styles[variant],
        styles[size],
        { backgroundColor: variant === 'default' ? backgroundColor : 'transparent' },
        { borderColor },
        pressed && styles.pressed,
        disabled && styles.disabled,
      ]}
    >
      <Text style={[styles.text, { color: textColor }]}>
        {children}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: {
    borderRadius: 6,
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 44, // Touch target
  },
  default: {
    // Solid background, no border
  },
  outline: {
    borderWidth: 1,
  },
  default: {
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  sm: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    minHeight: 36,
  },
  lg: {
    paddingHorizontal: 24,
    paddingVertical: 16,
    minHeight: 52,
  },
  text: {
    fontSize: 16,
    fontWeight: '600',
  },
  pressed: {
    opacity: 0.7,
  },
  disabled: {
    opacity: 0.5,
  },
});
```

#### Input

**File:** `components/ui/Input.tsx`

**Usage:**
```typescript
import { Input } from '@/components/ui/Input';

<Input
  placeholder="Search..."
  value={searchQuery}
  onChangeText={setSearchQuery}
  autoCapitalize="none"
  returnKeyType="search"
/>
```

**Implementation Pattern:**
```typescript
import { TextInput, StyleSheet } from 'react-native';
import { useThemeColor } from '@/hooks/useThemeColor';

export function Input({ style, ...props }) {
  const textColor = useThemeColor({}, 'text');
  const backgroundColor = useThemeColor({}, 'inputBackground');
  const borderColor = useThemeColor({}, 'border');
  const placeholderColor = useThemeColor({}, 'textSecondary');
  
  return (
    <TextInput
      style={[
        styles.input,
        { 
          backgroundColor,
          color: textColor,
          borderColor,
        },
        style,
      ]}
      placeholderTextColor={placeholderColor}
      {...props}
    />
  );
}

const styles = StyleSheet.create({
  input: {
    minHeight: 44, // Touch target
    borderWidth: 1,
    borderRadius: 6,
    paddingHorizontal: 12,
    paddingVertical: 8,
    fontSize: 16,
  },
});
```

#### Card

**Files:** `components/ui/*` (custom per use case)

**Pattern:**
```typescript
function Card({ children }) {
  const backgroundColor = useThemeColor({}, 'card');
  const borderColor = useThemeColor({}, 'border');
  
  return (
    <View style={[
      styles.card,
      { backgroundColor, borderColor }
    ]}>
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    borderRadius: 8,
    borderWidth: 1,
    padding: 16,
    ...Platform.select({
      ios: {
        shadowColor: '#000',
        shadowOffset: { width: 0, height: 1 },
        shadowOpacity: 0.05,
        shadowRadius: 2,
      },
      android: {
        elevation: 1,
      },
    }),
  },
});
```

#### Chat Message Bubble

**File:** `components/chat/Message.tsx`

**User Message (Blue Bubble):**
```typescript
<View style={[
  styles.userMessage,
  { backgroundColor: BrandColors.blue[500] }
]}>
  <Text style={styles.userText}>{content}</Text>
</View>

const styles = StyleSheet.create({
  userMessage: {
    alignSelf: 'flex-end',
    maxWidth: '80%',
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderRadius: 20,
    marginVertical: 4,
  },
  userText: {
    fontSize: 16,
    color: '#FFFFFF',
    lineHeight: 22,
  },
});
```

**Assistant Message (Plain):**
```typescript
<View style={styles.assistantMessage}>
  <Avatar type="assistant" />
  <View style={styles.assistantContent}>
    <Markdown>{content}</Markdown>
  </View>
</View>

const styles = StyleSheet.create({
  assistantMessage: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    marginVertical: 8,
    gap: 12,
  },
  assistantContent: {
    flex: 1,
    paddingRight: 16,
  },
});
```

#### Drawer/Modal

**File:** `components/ChatDrawer.tsx`

**Pattern:**
```typescript
import { Modal, View, Animated } from 'react-native';

<Modal
  visible={isOpen}
  transparent
  animationType="none"
  onRequestClose={onClose}
  statusBarTranslucent
>
  <View style={styles.container}>
    {/* Backdrop */}
    <Animated.View style={[styles.backdrop, backdropStyle]}>
      <TouchableOpacity onPress={onClose} style={styles.backdropTouch} />
    </Animated.View>
    
    {/* Drawer Content */}
    <Animated.View style={[styles.drawer, drawerStyle, { backgroundColor }]}>
      {children}
    </Animated.View>
  </View>
</Modal>

const styles = StyleSheet.create({
  backdrop: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(0, 0, 0, 0.5)',
  },
  drawer: {
    position: 'absolute',
    left: 0,
    top: 0,
    bottom: 0,
    width: 320,
    ...Platform.select({
      ios: {
        shadowColor: '#000',
        shadowOffset: { width: 2, height: 0 },
        shadowOpacity: 0.25,
        shadowRadius: 8,
      },
      android: {
        elevation: 8,
      },
    }),
  },
});
```

### Icon System

**File:** `components/icons.tsx`

**Available Icons:**
- ArrowUpIcon, StopIcon, PaperclipIcon, XCircleIcon, XIcon
- MessageIcon, SparklesIcon, GlobeIcon, LockIcon
- ThumbUpIcon, ThumbDownIcon, CopyIcon, CheckIcon
- PlusIcon, SearchIcon, MenuIcon
- BotIcon, UserIcon, SettingsIcon, LogOutIcon
- SunIcon, MoonIcon, MonitorIcon
- ChevronDownIcon
- ImageIcon, FileIcon

**Usage:**
```typescript
import { MenuIcon, SearchIcon, PlusIcon } from '@/components/icons';

<MenuIcon size={22} color={textColor} />
<SearchIcon size={18} color={textSecondaryColor} />
<PlusIcon size={16} color={textColor} />
```

**Custom Icon Implementation:**
```typescript
import Svg, { Path } from 'react-native-svg';

export function CustomIcon({ size = 24, color = '#000' }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path
        d="M..." // SVG path data
        stroke={color}
        strokeWidth={2}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </Svg>
  );
}
```

---

## Accessibility Guidelines

### Touch Targets

**Minimum Size:** 44x44 points (iOS HIG, Material Design guidelines)

```typescript
const styles = StyleSheet.create({
  button: {
    minHeight: 44,
    minWidth: 44,
  },
});
```

**Padding for Smaller Visual Elements:**
```typescript
// Icon is 20x20, but touch target is 44x44
<TouchableOpacity style={{ padding: 12 }}>
  <Icon size={20} />
</TouchableOpacity>
```

### VoiceOver & TalkBack

**Accessibility Labels:**
```typescript
<TouchableOpacity
  accessibilityLabel="Open menu"
  accessibilityHint="Opens the navigation drawer"
  accessibilityRole="button"
>
  <MenuIcon />
</TouchableOpacity>
```

**Grouping Content:**
```typescript
<View accessible accessibilityLabel="Message from assistant">
  <Avatar />
  <Text>Message content</Text>
</View>
```

**Hide Decorative Elements:**
```typescript
<View accessibilityElementsHidden={true}>
  <DecorativeIcon />
</View>
```

### Color Contrast

All text meets **WCAG 2.1 AA** standards (minimum 4.5:1 contrast ratio):

| Combination | Contrast Ratio | Pass |
|-------------|----------------|------|
| Light: `#0F0F0F` on `#FFFFFF` | 19.5:1 | ✅ AAA |
| Dark: `#FAFAFA` on `#09090B` | 18.2:1 | ✅ AAA |
| Secondary Light: `#71717A` on `#FFFFFF` | 5.7:1 | ✅ AA |
| Secondary Dark: `#A1A1AA` on `#09090B` | 8.1:1 | ✅ AAA |

### Dynamic Type Support

Support iOS Dynamic Type and Android font scaling:

```typescript
import { Text, useWindowDimensions, PixelRatio } from 'react-native';

// Allow text to scale
<Text allowFontScaling={true}>
  Scalable text
</Text>

// Disable scaling for specific elements (e.g., badges)
<Text allowFontScaling={false}>
  BETA
</Text>
```

### Haptic Feedback

Provide tactile feedback for interactions (iOS only, gracefully degrades on Android):

```typescript
import * as Haptics from 'expo-haptics';

// Light tap
await Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);

// Medium impact
await Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);

// Heavy impact (rare, for important actions)
await Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Heavy);

// Success notification
await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
```

**Usage Examples:**
- Light: Tapping list items, clearing search
- Medium: Starting new chat, sending message
- Heavy: (Reserved for critical actions)
- Success: Message sent, file uploaded

---

## Best Practices

### General

1. **Use Design Tokens:** Never hardcode colors—always use `useThemeColor` hook
2. **Consistent Spacing:** Follow 8px grid (multiples of 4/8)
3. **StyleSheet.create:** Always use for performance optimization
4. **Test Both Themes:** Verify light and dark mode for every component
5. **Test on Real Devices:** Simulators don't reflect actual performance

### Performance

1. **Avoid Inline Styles:**
   ```typescript
   // ❌ Bad - creates new object on every render
   <View style={{ padding: 16 }} />
   
   // ✅ Good - reuses style object
   <View style={styles.container} />
   
   const styles = StyleSheet.create({
     container: { padding: 16 },
   });
   ```

2. **Memoize Dynamic Styles:**
   ```typescript
   const dynamicStyle = useMemo(() => ({
     backgroundColor: useThemeColor({}, 'background'),
   }), [colorScheme]);
   ```

3. **Use FlatList for Long Lists:**
   ```typescript
   <FlatList
     data={items}
     renderItem={({ item }) => <Item data={item} />}
     keyExtractor={(item) => item.id}
     windowSize={10}  // Optimize for performance
   />
   ```

### Layout

1. **Safe Area Handling:**
   ```typescript
   import { SafeAreaView } from 'react-native-safe-area-context';
   
   <SafeAreaView style={{ flex: 1 }} edges={['top', 'bottom']}>
     {content}
   </SafeAreaView>
   ```

2. **Keyboard Avoidance:**
   ```typescript
   <KeyboardAvoidingView
     behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
     style={{ flex: 1 }}
   >
     {content}
   </KeyboardAvoidingView>
   ```

3. **Responsive Sizing:**
   ```typescript
   import { useWindowDimensions } from 'react-native';
   
   const { width } = useWindowDimensions();
   const isTablet = width >= 768;
   
   <View style={{ 
     padding: isTablet ? 24 : 16,
     flexDirection: isTablet ? 'row' : 'column',
   }}>
   ```

### Platform-Specific Code

```typescript
import { Platform } from 'react-native';

const styles = StyleSheet.create({
  container: {
    ...Platform.select({
      ios: {
        shadowColor: '#000',
        shadowOffset: { width: 0, height: 2 },
        shadowOpacity: 0.1,
        shadowRadius: 4,
      },
      android: {
        elevation: 2,
      },
    }),
  },
  text: {
    fontSize: 16,
    ...Platform.select({
      ios: {
        fontFamily: 'System',
      },
      android: {
        fontFamily: 'Roboto',
      },
    }),
  },
});
```

### Animation

Use React Native Reanimated for smooth 60fps animations:

```typescript
import Animated, { 
  useSharedValue, 
  useAnimatedStyle, 
  withSpring,
  withTiming,
} from 'react-native-reanimated';

const translateX = useSharedValue(0);

const animatedStyle = useAnimatedStyle(() => ({
  transform: [{ translateX: translateX.value }],
}));

// Spring animation (natural feel)
translateX.value = withSpring(100, {
  damping: 20,
  stiffness: 90,
});

// Timing animation (precise control)
translateX.value = withTiming(100, { duration: 300 });

<Animated.View style={[styles.box, animatedStyle]} />
```

### Error Handling

1. **Graceful Degradation:**
   ```typescript
   const backgroundColor = useThemeColor({}, 'background') || '#FFFFFF';
   ```

2. **Safe Asset Loading:**
   ```typescript
   <Image
     source={{ uri: imageUrl }}
     defaultSource={require('@/assets/images/placeholder.png')}
     onError={() => console.warn('Image failed to load')}
   />
   ```

3. **Toast Notifications:**
   ```typescript
   import Toast from 'react-native-toast-message';
   
   Toast.show({
     type: 'error',
     text1: 'Error',
     text2: 'Failed to send message',
     visibilityTime: 3000,
   });
   ```

---

## Quick Reference

### Common Patterns Cheat Sheet

| Pattern | Code |
|---------|------|
| **Flex row** | `flexDirection: 'row'` |
| **Center** | `alignItems: 'center', justifyContent: 'center'` |
| **Gap** | `gap: 8` |
| **Rounded corners** | `borderRadius: 6` |
| **Shadow (iOS)** | `shadowColor: '#000', shadowOpacity: 0.1, shadowRadius: 4` |
| **Elevation (Android)** | `elevation: 2` |
| **Full width** | `width: '100%'` |
| **Padding** | `paddingHorizontal: 16, paddingVertical: 8` |
| **Text size** | `fontSize: 16` |
| **Font weight** | `fontWeight: '600'` |
| **Hidden** | `display: 'none'` |

### Color Usage Quick Reference

```typescript
// Primary text
color: useThemeColor({}, 'text')

// Secondary text
color: useThemeColor({}, 'textSecondary')

// Background
backgroundColor: useThemeColor({}, 'background')

// Input background
backgroundColor: useThemeColor({}, 'inputBackground')

// Border
borderColor: useThemeColor({}, 'border')

// Brand accent
color: BrandColors.blue[500]

// Destructive action
color: useThemeColor({}, 'destructive')
```

---

## Resources

### Official Documentation
- [React Native Docs](https://reactnative.dev/docs/getting-started)
- [Expo Documentation](https://docs.expo.dev/)
- [iOS Human Interface Guidelines](https://developer.apple.com/design/human-interface-guidelines/)
- [Material Design 3](https://m3.material.io/)
- [React Native Accessibility](https://reactnative.dev/docs/accessibility)

### Tools
- [Contrast Checker](https://webaim.org/resources/contrastchecker/)
- [Color Palette Generator](https://coolors.co/)
- [React Native Shadow Generator](https://ethercreative.github.io/react-native-shadow-generator/)

### Libraries Used
- `react-native-reanimated` - High-performance animations
- `react-native-gesture-handler` - Advanced gesture handling
- `react-native-safe-area-context` - Safe area management
- `react-native-svg` - SVG icon rendering
- `expo-haptics` - Haptic feedback
- `react-native-toast-message` - Toast notifications

---

**Maintainers:** Update this guide when adding new design tokens, components, or patterns.  
**Questions?** Refer to existing implementations in `components/ui/` (primitives) or `components/chat/` (feature components).

**Last Updated:** November 2025  
**Version:** 1.0

