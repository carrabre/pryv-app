import "react-native-get-random-values";
import "react-native-url-polyfill/auto";
import {
	DarkTheme,
	DefaultTheme,
	ThemeProvider as NavigationThemeProvider,
} from "@react-navigation/native";
import { useFonts } from "expo-font";
import { Stack, useRouter, useSegments } from "expo-router";
import * as SplashScreen from "expo-splash-screen";
import * as Linking from "expo-linking";
import { useEffect, useRef, useState, type ComponentType } from "react";
import Toast from "react-native-toast-message";

import { StatusBar, Alert, Button } from "react-native";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { Colors } from "../constants/Colors";
import { AccountProvider, useAccount } from "@/providers/AccountProvider";
import { ThemeProvider, useTheme } from "@/providers/ThemeProvider";
import { SubscriptionProvider, useSubscriptionContext } from "@/providers/SubscriptionProvider";
import { ChatHistoryProvider } from "@/providers/ChatHistoryProvider";
import { ChatProvider } from "@/providers/ChatProvider";
import { NotificationsProvider } from "@/providers/NotificationsProvider";
import { useSpeechToTextPreload } from "@/hooks/useSpeechToTextPreload";
import { clearTemporaryMedia } from "@/utils/temporaryMedia";
import { LoadingScreen } from "@/components/LoadingScreen";
import RecoveryScreen from "./recovery";
import { ErrorScreen } from "@/components/ErrorScreen";

// Development builds only: production bundles leave the banner (and its test-root text) out.
const TestAttestationBanner: ComponentType | null = __DEV__
	? // eslint-disable-next-line @typescript-eslint/no-require-imports
		require("@/components/TestAttestationBanner").TestAttestationBanner
	: null;

// Prevent the splash screen from auto-hiding before asset loading is complete.
SplashScreen.preventAutoHideAsync();

// Copies of picked files and recordings that a crash or an earlier version left behind.
void clearTemporaryMedia();

export function RootLayoutNav() {
	const router = useRouter();
	const segments = useSegments();
	const [openLocalBackup, setOpenLocalBackup] = useState(false);
	const { hasResolvedAuth, isAuthenticated, error, refreshUser, user } = useAccount();
	const { refresh: refreshSubscription } = useSubscriptionContext();
	const { colorScheme } = useTheme();

	useSpeechToTextPreload(true);

	const handledInitialUrlRef = useRef(false);

	// What a deep link does besides opening a screen (app/+native-intent.tsx)
	useEffect(() => {
		const refreshBillingState = async () => {
			await Promise.allSettled([refreshSubscription(), refreshUser()]);
		};

		const handleDeepLink = async (url: string) => {
			const { hostname, path } = Linking.parse(url);
			const target = [hostname, path].filter(Boolean).join("/").replace(/^\/+|\/+$/g, "");

			if (target === "payment/success" || target === "stripe-success" || target === "manage") {
				await refreshBillingState();
			} else if (target === "payment/cancel" || target === "stripe-cancel") {
				Alert.alert(
					"Payment Cancelled",
					"You can subscribe anytime from the subscription panel.",
					[
						{
							text: "OK",
							onPress: () =>
								router.navigate({ pathname: "/chat", params: { panel: "subscription" } }),
						},
					]
				);
			}
		};

		// Listen for deep links while app is open
		const subscription = Linking.addEventListener('url', (event) => {
			void handleDeepLink(event.url);
		});

		// Check once if app was opened with a deep link
		if (!handledInitialUrlRef.current) {
			handledInitialUrlRef.current = true;
			Linking.getInitialURL().then((url) => {
				if (url) {
					void handleDeepLink(url);
				}
			});
		}

		return () => {
			subscription.remove();
		};
	}, [refreshSubscription, refreshUser, router]);

	useEffect(() => {
		if (!hasResolvedAuth) {
			return;
		}

		const firstSegment = segments[0];
		const inAuthGroup = firstSegment === 'login';
		const inCompatibilityRoute =
			firstSegment === "manage" || firstSegment === "subscription";
		const inPublicHomeRoute = firstSegment === undefined;
		const inDevSelfTest = __DEV__ && firstSegment === 'dev-self-test';
		const allowGuestRoute = inPublicHomeRoute || inAuthGroup || firstSegment === 'recovery' || inDevSelfTest;

		if (!isAuthenticated && (firstSegment === 'chat' || inCompatibilityRoute)) {
			router.replace('/');
			return;
		}

		if (!isAuthenticated && !allowGuestRoute) {
			router.replace('/');
			return;
		}

		if (isAuthenticated && inAuthGroup) {
			router.replace('/chat');
		}
	}, [hasResolvedAuth, isAuthenticated, router, segments]);

	if (openLocalBackup) return <RecoveryScreen onClose={() => setOpenLocalBackup(false)} />;

	// The development self-test runs without sign-in or a reachable account backend.
	const inDevSelfTest = __DEV__ && segments[0] === "dev-self-test";

	if (!hasResolvedAuth && segments[0] !== "recovery" && !inDevSelfTest) {
		return (
			<NavigationThemeProvider value={colorScheme === "dark" ? DarkTheme : DefaultTheme}>
				<StatusBar
					backgroundColor={Colors[colorScheme].background}
					barStyle={colorScheme === "dark" ? "light-content" : "dark-content"}
				/>
				<LoadingScreen />
				<Button title="Open offline backup" onPress={() => setOpenLocalBackup(true)} />
			</NavigationThemeProvider>
		);
	}

	// Once the account is loaded, a failed refresh must not replace the open chat and its draft.
	if (error && !user && segments[0] !== "recovery" && !inDevSelfTest) {
		return (
			<NavigationThemeProvider value={colorScheme === "dark" ? DarkTheme : DefaultTheme}>
				<StatusBar
					backgroundColor={Colors[colorScheme].background}
					barStyle={colorScheme === "dark" ? "light-content" : "dark-content"}
				/>
				<ErrorScreen message={error} onRetry={refreshUser} />
				<Button title="Open offline backup" onPress={() => setOpenLocalBackup(true)} />
			</NavigationThemeProvider>
		);
	}

	return (
		<NavigationThemeProvider value={colorScheme === "dark" ? DarkTheme : DefaultTheme}>
			<StatusBar
				backgroundColor={Colors[colorScheme].background}
				barStyle={colorScheme === "dark" ? "light-content" : "dark-content"}
			/>
			<Stack screenOptions={{ headerShown: false }}>
				<Stack.Screen name="login" />
				<Stack.Screen name="chat" />
				<Stack.Screen name="manage" />
				<Stack.Screen name="recovery" />
				<Stack.Screen name="subscription" />
				<Stack.Screen name="+not-found" />
			</Stack>
		</NavigationThemeProvider>
	);
}

export default function RootLayout() {
	const [loaded] = useFonts({
		SpaceMono: require("../assets/fonts/SpaceMono-Regular.ttf"),
	});

	useEffect(() => {
		if (loaded) {
			SplashScreen.hideAsync();
		}
	}, [loaded]);

	if (!loaded) {
		return <LoadingScreen />;
	}

	return (
		<GestureHandlerRootView style={{ flex: 1 }}>
			<AccountProvider>
				<NotificationsProvider>
					<SubscriptionProvider>
						<ChatHistoryProvider>
							<ChatProvider>
								<ThemeProvider>
									<RootLayoutNav />
									<Toast />
									{__DEV__ && TestAttestationBanner && process.env.EXPO_PUBLIC_PRYV_SEALED_TEST_ROOT ? <TestAttestationBanner /> : null}
								</ThemeProvider>
							</ChatProvider>
						</ChatHistoryProvider>
					</SubscriptionProvider>
				</NotificationsProvider>
			</AccountProvider>
		</GestureHandlerRootView>
	);
}
