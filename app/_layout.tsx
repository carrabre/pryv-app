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
import { useEffect, useState } from "react";
import { ThirdwebProvider } from "thirdweb/react";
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
import { LoadingScreen } from "@/components/LoadingScreen";

import RecoveryScreen from "./recovery";
import { ErrorScreen } from "@/components/ErrorScreen";

// Prevent the splash screen from auto-hiding before asset loading is complete.
SplashScreen.preventAutoHideAsync();

const thirdwebClientId = process.env.EXPO_PUBLIC_THIRDWEB_CLIENT_ID;
if (!thirdwebClientId) {
	throw new Error(
		"Missing EXPO_PUBLIC_THIRDWEB_CLIENT_ID - please add it to your .env file",
	);
}

export function RootLayoutNav() {
	const router = useRouter();
	const segments = useSegments();
	const [openLocalBackup, setOpenLocalBackup] = useState(false);
	const { hasResolvedAuth, isAuthenticated, error, refreshUser } = useAccount();
	const { refresh: refreshSubscription } = useSubscriptionContext();
	const { colorScheme } = useTheme();

	useSpeechToTextPreload(true);

	// Handle deep links for Stripe redirects and other navigation
	useEffect(() => {
		const refreshBillingState = async () => {
			await Promise.allSettled([refreshSubscription(), refreshUser()]);
		};

		const navigateToChatShell = (
			options?: {
				panel?: "history" | "account" | "subscription";
				overlay?: "auth";
				debugPrompt?: string;
				debugPromptNonce?: string;
			}
		) => {
			const debugParams =
				__DEV__ && options?.debugPrompt
					? {
							debugPrompt: options.debugPrompt,
							...(options.debugPromptNonce
								? { debugPromptNonce: options.debugPromptNonce }
								: {}),
						}
					: {};
			if (!options?.panel && !options?.overlay) {
				router.replace(
					Object.keys(debugParams).length > 0
						? { pathname: "/chat", params: debugParams }
						: "/chat"
				);
				return;
			}

			router.replace({
				pathname: "/chat",
				params: {
					...(options.panel ? { panel: options.panel } : {}),
					...(options.overlay ? { overlay: options.overlay } : {}),
					...debugParams,
				},
			});
		};

		const handleDeepLink = async (event: { url: string }) => {
			const { hostname, path, queryParams } = Linking.parse(event.url);
			const normalizedPath = path
				? path.startsWith("/")
					? path
					: `/${path}`
				: "";
			const debugPrompt =
				__DEV__ && typeof queryParams?.debugPrompt === "string"
					? queryParams.debugPrompt
					: undefined;
			const debugPromptNonce =
				__DEV__ && typeof queryParams?.debugPromptNonce === "string"
					? queryParams.debugPromptNonce
					: undefined;

			// Handle payment success (pryvapp://payment/success)
			if (hostname === "payment" && normalizedPath === "/success") {
				await refreshBillingState();
				navigateToChatShell({ panel: "subscription" });
			}
			// Handle payment cancel (pryvapp://payment/cancel)
			else if (hostname === "payment" && normalizedPath === "/cancel") {
				Alert.alert(
					"Payment Cancelled",
					"You can subscribe anytime from the subscription panel.",
					[
						{
							text: "OK",
							onPress: () => navigateToChatShell({ panel: "subscription" }),
						},
					]
				);
			}
			// Handle direct navigation to chat
			else if (hostname === "chat" || normalizedPath === "/chat") {
				navigateToChatShell({ debugPrompt, debugPromptNonce });
			}
			// Handle manage/customer portal return
			else if (hostname === "manage" || normalizedPath === "/manage") {
				await refreshBillingState();
				navigateToChatShell({ panel: "account" });
			}
			// Legacy support for old stripe-success/stripe-cancel format
			else if (
				hostname === "stripe-success" ||
				normalizedPath.includes("stripe-success")
			) {
				await refreshBillingState();
				navigateToChatShell({ panel: "subscription" });
			} else if (
				hostname === "stripe-cancel" ||
				normalizedPath.includes("stripe-cancel")
			) {
				Alert.alert(
					"Payment Cancelled",
					"You can subscribe anytime from the subscription panel.",
					[
						{
							text: "OK",
							onPress: () => navigateToChatShell({ panel: "subscription" }),
						},
					]
				);
			}
		};

		// Listen for deep links while app is open
		const subscription = Linking.addEventListener('url', (event) => {
			void handleDeepLink(event);
		});

		// Check if app was opened with a deep link
		Linking.getInitialURL().then((url) => {
			if (url) {
				void handleDeepLink({ url });
			}
		});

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
		const allowGuestRoute = inPublicHomeRoute || inAuthGroup || firstSegment === 'recovery';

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

	if (!hasResolvedAuth && segments[0] !== "recovery") {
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

	if (error && segments[0] !== "recovery") {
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
			<ThirdwebProvider>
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
