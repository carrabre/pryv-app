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
import { useEffect } from "react";
import { ThirdwebProvider } from "thirdweb/react";
import Toast from "react-native-toast-message";

import { StatusBar, Alert } from "react-native";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { Colors } from "../constants/Colors";
import { AccountProvider, useAccount } from "@/providers/AccountProvider";
import { ThemeProvider, useTheme } from "@/providers/ThemeProvider";
import { SubscriptionProvider, useSubscriptionContext } from "@/providers/SubscriptionProvider";
import { ChatHistoryProvider } from "@/providers/ChatHistoryProvider";
import { ChatProvider } from "@/providers/ChatProvider";
import { NotificationsProvider } from "@/providers/NotificationsProvider";
import { useSpeechToTextPreload } from "@/hooks/useSpeechToTextPreload";
import { LoadingScreen } from "@/components/LoadingScreen";

import { ErrorScreen } from "@/components/ErrorScreen";
import { client, chain } from "@/lib/thirdweb";

// Prevent the splash screen from auto-hiding before asset loading is complete.
SplashScreen.preventAutoHideAsync();

const thirdwebClientId = process.env.EXPO_PUBLIC_THIRDWEB_CLIENT_ID;
if (!thirdwebClientId) {
	throw new Error(
		"Missing EXPO_PUBLIC_THIRDWEB_CLIENT_ID - please add it to your .env file",
	);
}

function disableConsoleOutput() {
	const g = globalThis as any;
	if (g.__pryvConsoleDisabled) {
		return;
	}
	g.__pryvConsoleDisabled = true;
	const noop = (..._args: unknown[]) => {};
	console.log = noop;
	console.info = noop;
	console.warn = noop;
	console.error = noop;
	console.debug = noop;
	console.trace = noop;
}

const shouldDisableConsole =
	!__DEV__ &&
	(process.env.EXPO_PUBLIC_DISABLE_CONSOLE || "").toLowerCase() === "true";

if (shouldDisableConsole) {
	disableConsoleOutput();
}

function RootLayoutNav() {
	const router = useRouter();
	const segments = useSegments();
	const { isAuthenticated, isLoading, error, refreshUser } = useAccount();
	const { checking: checkingSubscription } = useSubscriptionContext();
	const { colorScheme } = useTheme();

	useSpeechToTextPreload(true);

	// Handle deep links for Stripe redirects and other navigation
	useEffect(() => {
		const handleDeepLink = (event: { url: string }) => {
			const { hostname, path } = Linking.parse(event.url);

			// Handle payment success (pryvapp://payment/success)
			if (hostname === 'payment' && path === '/success') {
				Alert.alert(
					'Payment Successful!',
					'Your subscription has been activated.',
					[
						{
							text: 'View Subscription',
							onPress: () => router.push('/subscription'),
						},
					]
				);
			}
			// Handle payment cancel (pryvapp://payment/cancel)
			else if (hostname === 'payment' && path === '/cancel') {
				Alert.alert(
					'Payment Cancelled',
					'You can subscribe anytime from the subscription page.',
					[
						{
							text: 'OK',
							onPress: () => router.push('/subscription'),
						},
					]
				);
			}
			// Handle direct navigation to chat
			else if (hostname === 'chat' || path === '/chat') {
				router.push('/chat');
			}
			// Handle manage/customer portal return
			else if (hostname === 'manage' || path === '/manage') {
				router.push('/manage');
			}
			// Legacy support for old stripe-success/stripe-cancel format
			else if (hostname === 'stripe-success' || path?.includes('stripe-success')) {
				Alert.alert(
					'Payment Successful!',
					'Your subscription has been activated.',
					[
						{
							text: 'OK',
							onPress: () => router.push('/subscription'),
						},
					]
				);
			} else if (hostname === 'stripe-cancel' || path?.includes('stripe-cancel')) {
				Alert.alert(
					'Payment Cancelled',
					'You can subscribe anytime from the subscription page.',
					[
						{
							text: 'OK',
							onPress: () => router.push('/subscription'),
						},
					]
				);
			}
		};

		// Listen for deep links while app is open
		const subscription = Linking.addEventListener('url', handleDeepLink);

		// Check if app was opened with a deep link
		Linking.getInitialURL().then((url) => {
			if (url) {
				handleDeepLink({ url });
			}
		});

		return () => {
			subscription.remove();
		};
	}, [router]);

	useEffect(() => {
		const firstSegment = segments[0];
		const inAuthGroup = firstSegment === 'login';

		if (!isAuthenticated && !isLoading && !inAuthGroup) {
			router.replace('/login');
			return;
		}

		if (isAuthenticated && inAuthGroup) {
			router.replace('/chat');
		}
	}, [checkingSubscription, isAuthenticated, isLoading, router, segments]);

	if (error) {
		return (
			<NavigationThemeProvider value={colorScheme === "dark" ? DarkTheme : DefaultTheme}>
				<StatusBar
					backgroundColor={Colors[colorScheme].background}
					barStyle={colorScheme === "dark" ? "light-content" : "dark-content"}
				/>
				<ErrorScreen message={error} onRetry={refreshUser} />
			</NavigationThemeProvider>
		);
	}

	if (isAuthenticated && checkingSubscription) {
		return <LoadingScreen />;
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
			<ThirdwebProvider client={client} activeChain={chain}>
				<AccountProvider>
					<NotificationsProvider>
						<SubscriptionProvider>
							<ChatHistoryProvider>
								<ChatProvider>
									<ThemeProvider>
										<RootLayoutNav />
										<Toast />
									</ThemeProvider>
								</ChatProvider>
							</ChatHistoryProvider>
						</SubscriptionProvider>
					</NotificationsProvider>
				</AccountProvider>
			</ThirdwebProvider>
		</GestureHandlerRootView>
	);
}
