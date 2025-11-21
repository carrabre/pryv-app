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
import { SubscriptionProvider } from "@/providers/SubscriptionProvider";
import { ChatHistoryProvider } from "@/providers/ChatHistoryProvider";
import { PASSWORD_GATE_ENABLED } from "@/constants/api";
import { LoadingScreen } from "@/components/LoadingScreen";

import { ErrorScreen } from "@/components/ErrorScreen";

// Prevent the splash screen from auto-hiding before asset loading is complete.
SplashScreen.preventAutoHideAsync();

const thirdwebClientId = process.env.EXPO_PUBLIC_THIRDWEB_CLIENT_ID;
if (!thirdwebClientId) {
	throw new Error(
		"Missing EXPO_PUBLIC_THIRDWEB_CLIENT_ID - please add it to your .env file",
	);
}

function RootLayoutNav() {
	const router = useRouter();
	const segments = useSegments();
	const { isAuthenticated, error, refreshUser } = useAccount();
	const { colorScheme } = useTheme();

	// Handle deep links for Stripe redirects and other navigation
	useEffect(() => {
		const handleDeepLink = (event: { url: string }) => {
			const { hostname, path, queryParams } = Linking.parse(event.url);

			console.log('🔗 [LAYOUT] Deep link received:', { hostname, path, queryParams, url: event.url });

			// Handle payment success (pryvapp://payment/success)
			if (hostname === 'payment' && path === '/success') {
				console.log('✅ [LAYOUT] Payment successful, session:', queryParams?.session_id);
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
				console.log('⚠️ [LAYOUT] Payment cancelled');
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
				console.log('📱 [LAYOUT] Navigating to chat');
				router.push('/chat');
			}
			// Handle manage/customer portal return
			else if (hostname === 'manage' || path === '/manage') {
				console.log('🔧 [LAYOUT] Returning from customer portal');
				router.push('/manage');
			}
			// Legacy support for old stripe-success/stripe-cancel format
			else if (hostname === 'stripe-success' || path?.includes('stripe-success')) {
				console.log('✅ [LAYOUT] Stripe payment successful (legacy)');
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
				console.log('⚠️ [LAYOUT] Stripe payment cancelled (legacy)');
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
				console.log('🔗 [LAYOUT] Initial URL:', url);
				handleDeepLink({ url });
			}
		});

		return () => {
			subscription.remove();
		};
	}, [router]);

	useEffect(() => {
		const inAuthGroup = segments[0] === 'login';
		const inPasswordGateGroup = segments[0] === 'beta-waitlist';
		const inChatGroup = segments[0] === 'chat' || segments[0] === 'manage';
		const inSubscriptionGroup = segments[0] === 'subscription';

		if (!isAuthenticated && !inAuthGroup) {
			// Redirect to login if not authenticated
			console.log('🔒 [LAYOUT] Not authenticated, redirecting to login');
			router.replace('/login');
		} else if (isAuthenticated && inAuthGroup) {
			// After successful login, check if password gate is enabled
			if (PASSWORD_GATE_ENABLED) {
				console.log('✅ [LAYOUT] Authenticated, password gate enabled, redirecting to password gate');
				router.replace('/beta-waitlist');
			} else {
				console.log('✅ [LAYOUT] Authenticated, password gate disabled, redirecting to chat');
				router.replace('/chat');
			}
		} else if (isAuthenticated && inPasswordGateGroup && !PASSWORD_GATE_ENABLED) {
			// If user somehow ends up on password gate screen but it's disabled, redirect to chat
			console.log('⚠️ [LAYOUT] Password gate is disabled, redirecting to chat');
			router.replace('/chat');
		} else if (!isAuthenticated && (inPasswordGateGroup || inChatGroup || inSubscriptionGroup)) {
			// Ensure user is authenticated before accessing password gate, chat, or subscription
			console.log('🔒 [LAYOUT] Attempting to access protected route without authentication, redirecting to login');
			router.replace('/login');
		}
	}, [isAuthenticated, segments]);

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

	return (
		<NavigationThemeProvider value={colorScheme === "dark" ? DarkTheme : DefaultTheme}>
			<StatusBar
				backgroundColor={Colors[colorScheme].background}
				barStyle={colorScheme === "dark" ? "light-content" : "dark-content"}
			/>
			<Stack screenOptions={{ headerShown: false }}>
				<Stack.Screen name="login" />
				<Stack.Screen name="beta-waitlist" />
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
			<ThirdwebProvider>
				<AccountProvider>
					<SubscriptionProvider>
						<ChatHistoryProvider>
							<ThemeProvider>
								<RootLayoutNav />
								<Toast />
							</ThemeProvider>
						</ChatHistoryProvider>
					</SubscriptionProvider>
				</AccountProvider>
			</ThirdwebProvider>
		</GestureHandlerRootView>
	);
}
