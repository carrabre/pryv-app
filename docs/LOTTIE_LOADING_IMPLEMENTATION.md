# Lottie Loading Animation Implementation

## Overview
Replaced all loading indicators throughout the app with a beautiful Lottie animation (`loading.json`). The animation features concentric circles with a pulsing blue gradient effect.

## Changes Made

### 1. New Components Created

#### `components/LottieLoading.tsx`
- Reusable component for displaying the Lottie animation
- Configurable size prop (default: 40px)
- Used throughout the app for all loading states

#### `components/LoadingScreen.tsx`
- Full-screen loading component
- Used for app initialization and font loading
- Centered Lottie animation with background color matching theme

### 2. Components Updated

#### Button Components
- **`components/ui/Button.tsx`**: Replaced `ActivityIndicator` with `LottieLoading`
  - Small buttons: 24px
  - Default buttons: 28px
  - Large buttons: 32px

- **`components/ThemedButton.tsx`**: Replaced `ActivityIndicator` with `LottieLoading` (20px)

#### Screen Components
- **`screens/SubscriptionScreen.tsx`**: 
  - Checking subscription: 24px
  - Manage button loading: 24px
  - Subscribe button loading: 28px

- **`app/manage.tsx`**: 
  - Refresh button loading: 24px

- **`app/_layout.tsx`**: 
  - Font loading: Full screen `LoadingScreen` component

#### Input Components
- **`components/ThemedInput.tsx`**: 
  - Submit button loading: 32px

#### Chat Components
- **`components/chat/ThinkingMessage.tsx`**: 
  - Complete rewrite using `LottieLoading` (32px)
  - Replaced custom animated dots with Lottie animation
  - Maintains same layout with avatar and bubble

### 3. Package Added
- **`lottie-react-native@7.2.2`**: Installed via `npx expo install`

## Usage Examples

### Basic Usage
```typescript
import { LottieLoading } from '@/components/LottieLoading';

<LottieLoading size={32} />
```

### In Buttons
```typescript
{loading ? (
  <LottieLoading size={28} />
) : (
  <Text>Submit</Text>
)}
```

### Full Screen
```typescript
import { LoadingScreen } from '@/components/LoadingScreen';

if (!dataLoaded) {
  return <LoadingScreen />;
}
```

## Animation Details
- **File**: `assets/images/loading.json`
- **Duration**: ~2.7 seconds (82 frames at 29.97 fps)
- **Design**: Concentric circles with pulsing scale animation
- **Colors**: Blue gradient (#87CEEE to #76CFF8)
- **Loop**: Infinite

## Benefits
1. **Consistent UX**: All loading states now use the same beautiful animation
2. **Brand Identity**: Custom animation reinforces app branding
3. **Modern Feel**: Lottie animations are smooth and performant
4. **Easy to Update**: Single animation file controls all loading indicators
5. **Size Flexibility**: Component accepts size prop for different use cases

## Files Changed
- `components/LottieLoading.tsx` (new)
- `components/LoadingScreen.tsx` (new)
- `components/ui/Button.tsx`
- `components/ThemedButton.tsx`
- `components/ThemedInput.tsx`
- `components/chat/ThinkingMessage.tsx`
- `screens/SubscriptionScreen.tsx`
- `app/_layout.tsx`
- `app/manage.tsx`
- `package.json` (added lottie-react-native)

## Testing Checklist
- [ ] Login screen (wallet connection)
- [ ] Chat screen (thinking message while AI responds)
- [ ] Subscription screen (checking status, subscribing, managing)
- [ ] Manage screen (refresh button)
- [ ] Button loading states
- [ ] App initialization (font loading)
- [ ] Input submission states
- [ ] Theme switching

