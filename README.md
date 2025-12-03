# Pryv Mobile Client

A React Native mobile application built with Expo that replicates the Pryv web chat interface. Features secure wallet-based authentication, AI-powered chat with multiple models, file attachments, and subscription management.

## Features

- 🔐 **Wallet Authentication** - Secure login with Thirdweb in-app wallets (Google, email, passkey)
- 💬 **AI Chat** - Real-time streaming chat with multiple AI models (GPT-5, Gemini, Claude, Grok)
- 📎 **File Attachments** - Support for images and PDF documents
- 🌐 **Web Search** - Enable web search for more informed responses
- 💳 **Subscription Management** - Track usage and manage subscription tiers
- 🎨 **Dark Mode** - Full light/dark theme support matching the web app
- ⚡ **Haptic Feedback** - Enhanced UX with tactile feedback
- 🔔 **Toast Notifications** - User-friendly error and success messages

## Tech Stack

- **Framework**: Expo (React Native)
- **Authentication**: Thirdweb v5
- **Navigation**: Expo Router
- **UI Components**: Custom components matching Pryv design system
- **State Management**: React hooks + Context API
- **Streaming**: NDJSON for real-time AI responses
- **Storage**: AsyncStorage for persistence

## Prerequisites

- Node.js 18+ and npm/yarn
- Expo CLI (`npm install -g expo-cli`)
- iOS Simulator (macOS) or Android Studio with emulator
- Thirdweb Client ID
- Access to Pryv TEE backend

## Installation

1. **Clone the repository**
   ```bash
   cd expo-starter
   ```

2. **Install dependencies**
   ```bash
   npm install
   # or
   yarn install
   ```

3. **Configure environment variables**
   
   Create a `.env` file in the root directory:
   ```env
   EXPO_PUBLIC_THIRDWEB_CLIENT_ID=your_thirdweb_client_id
   EXPO_PUBLIC_TEE_ENCLAVE_URL=https://your-backend-url.com
   ```
   
   See [ENVIRONMENT_VARIABLES.md](./docs/ENVIRONMENT_VARIABLES.md) for detailed documentation.

4. **Build the development client (ONE TIME ONLY)**
   ```bash
   npm run ios:dev    # For iOS
   # or
   npm run android:dev  # For Android
   ```

5. **Start the development server (daily use - no rebuild needed!)**
   ```bash
   npm start
   ```

6. **Run on device/simulator**
   - Press `i` for iOS simulator
   - Press `a` for Android emulator
   - Scan QR code for physical device

> **💡 Pro Tip**: After the initial build, you can make JavaScript changes and see them instantly without rebuilding! See [DEVELOPMENT.md](./DEVELOPMENT.md) for details.

## Deployment

See [docs/DEPLOYMENT.md](./docs/DEPLOYMENT.md) for the Xcode Cloud build flow (post-clone script, npm/pod install, and archive command).

## Project Structure

```
expo-starter/
├── app/                      # Expo Router screens
│   ├── _layout.tsx          # Root layout with providers
│   ├── index.tsx            # Entry point (redirects to login)
│   ├── login.tsx            # Wallet authentication screen
│   ├── chat.tsx             # Main chat interface
│   └── manage.tsx           # Settings and subscription
├── components/
│   ├── ui/                  # Reusable UI components
│   │   ├── Button.tsx
│   │   ├── Input.tsx
│   │   ├── Textarea.tsx
│   │   ├── Dropdown.tsx
│   │   └── Avatar.tsx
│   ├── chat/                # Chat-specific components
│   │   ├── Message.tsx
│   │   ├── ThinkingMessage.tsx
│   │   ├── MessageActions.tsx
│   │   ├── MultimodalInput.tsx
│   │   ├── Greeting.tsx
│   │   └── ModelSelector.tsx
│   └── icons.tsx            # SVG icon components
├── providers/
│   └── AccountProvider.tsx  # Authentication and user state
├── hooks/
│   ├── useChat.ts           # Chat logic and streaming
│   └── useSubscription.ts   # Subscription status
├── utils/
│   ├── api.ts               # API client utilities
│   ├── ndjson.ts            # NDJSON streaming
│   ├── attachments.ts       # File picker utilities
│   └── haptics.ts           # Haptic feedback
├── constants/
│   ├── api.ts               # API endpoints and limits
│   ├── models.ts            # AI model configurations
│   ├── Colors.ts            # Theme colors
│   └── thirdweb.ts          # Thirdweb configuration
└── assets/                  # Images and fonts
```

## Configuration

### Backend API

The app requires a Pryv TEE backend. Configure the URL in `.env`:

```env
EXPO_PUBLIC_TEE_ENCLAVE_URL=https://your-backend.com
```

**Required endpoints:**
- `POST /prompt` - Chat message submission (NDJSON streaming)
- `GET /user-hash` - User hash generation from wallet signature
- `GET /user` - User data retrieval
- `GET /subscription-status` - Subscription status

### Thirdweb

1. Create a project at [thirdweb.com](https://thirdweb.com)
2. Enable in-app wallets with desired auth methods (Google, email, passkey)
3. Copy your Client ID to `.env`

### File Size Limits

Configured in `constants/api.ts`:
- Images: 1.5 MB max
- PDFs: 32 MB max
- Max images per message: 5

## Usage

### Authentication Flow

1. User opens app → redirected to login screen
2. Connect wallet via Google, email, or passkey
3. App generates user hash via wallet signature
4. User data fetched from backend
5. Redirected to chat screen

### Chat Interface

- **Send messages**: Type and press send button
- **Attach files**: Tap paperclip icon to add images/PDFs
- **Web search**: Toggle globe icon to enable web search
- **Select model**: Use dropdown in header to switch AI models
- **Streaming**: Messages stream in real-time token by token
- **Actions**: Copy, thumbs up/down on assistant messages

### Subscription Management

Navigate to Settings (gear icon) to:
- View current plan (Free/Basic/Pro) and backend-entitled status
- Check remaining balance and provider (Apple vs Stripe)
- Upgrade/downgrade tiers or deep link to Apple’s manage screen
- Restore Apple purchases on iOS if you reinstall or switch devices

See [docs/APPLE_IAP_INTEGRATION.md](./docs/APPLE_IAP_INTEGRATION.md) for the full StoreKit + backend checklist.

Backend engineers: follow [docs/APPLE_IAP_SERVER_GUIDE.md](./docs/APPLE_IAP_SERVER_GUIDE.md) to keep the API in sync (receipt verification, storage schema, ASSN handling).

## Development

### Code Style

- TypeScript strict mode enabled
- React functional components with hooks
- Consistent naming: PascalCase for components, camelCase for functions
- Props interfaces defined for all components

### Theme System

Colors defined in `constants/Colors.ts` support light/dark modes:
- Use `useThemeColor` hook to access theme-aware colors
- Brand colors (Pryv blue) remain consistent across themes

### Adding New Features

1. Create component in appropriate directory
2. Update types if needed
3. Import and use in screens
4. Test on both iOS and Android
5. Verify dark mode support

## Troubleshooting

### Build Issues

```bash
# Clear cache and reinstall
rm -rf node_modules package-lock.json
npm install

# Clear Expo cache
expo start -c
```

### Thirdweb Issues

- Verify Client ID is correct
- Check wallet configuration in Thirdweb dashboard
- Ensure in-app wallets are enabled

### Backend Connection

- Verify TEE_ENCLAVE_URL is accessible
- Check CORS settings on backend
- Test endpoints with curl/Postman

### Image/Document Picker

- Ensure permissions are granted (iOS: Info.plist)
- Check file size doesn't exceed limits
- Verify MIME types are supported

## Building for Production

### iOS

```bash
# Install EAS CLI
npm install -g eas-cli

# Configure EAS
eas build:configure

# Build for iOS
eas build --platform ios
```

### Android

```bash
# Build for Android
eas build --platform android
```

## API Reference

### AccountProvider

```tsx
const { account, user, userHash, isAuthenticated, refreshUser } = useAccount();
```

### useChat Hook

```tsx
const { messages, status, dataStream, askAi, stop } = useChat({
  userId: account?.address,
});
```

### useSubscription Hook

```tsx
const { status, isLoading, error, refresh } = useSubscription({
  userId: account?.address,
});
```

## Contributing

1. Fork the repository
2. Create a feature branch
3. Make your changes
4. Test thoroughly on iOS and Android
5. Submit a pull request

## License

[Your License Here]

## Support

For issues and questions:
- GitHub Issues: [repository-url]
- Documentation: [docs-url]
- Discord: [discord-url]

---

Built with ❤️ using Expo and Thirdweb
