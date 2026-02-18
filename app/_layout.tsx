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
import { ChatProvider } from "@/providers/ChatProvider";
import { NotificationsProvider } from "@/providers/NotificationsProvider";
import { useSpeechToTextPreload } from "@/hooks/useSpeechToTextPreload";
import { LoadingScreen } from "@/components/LoadingScreen";

import { ErrorScreen } from "@/components/ErrorScreen";
import { client, chain } from "@/lib/thirdweb";
import { DIAGNOSTICS_ENABLED, diagLog } from "@/utils/diagnostics";

// Prevent the splash screen from auto-hiding before asset loading is complete.
SplashScreen.preventAutoHideAsync();

const thirdwebClientId = process.env.EXPO_PUBLIC_THIRDWEB_CLIENT_ID;
if (!thirdwebClientId) {
	throw new Error(
		"Missing EXPO_PUBLIC_THIRDWEB_CLIENT_ID - please add it to your .env file",
	);
}

function installDiagnosticsConsoleCapture() {
	if (!DIAGNOSTICS_ENABLED || !__DEV__) return;
	// Prevent double-install (Fast Refresh, navigation remounts).
	const g = globalThis as any;
	if (g.__pryvDiagnosticsConsoleInstalled) return;
	g.__pryvDiagnosticsConsoleInstalled = true;

	const consoleWindowMs = 2000;
	const consoleMaxPerWindow = 80;
	g.__pryvConsoleBudget = {
		resetAt: Date.now() + consoleWindowMs,
		count: 0,
		dropped: 0,
	};
	// Silence native console output to avoid Hermes inspector crashes.
	g.__pryvConsoleSilenced = true;
	g.__pryvConsoleOriginals = {
		log: console.log.bind(console),
		info: console.info.bind(console),
		warn: console.warn.bind(console),
		error: console.error.bind(console),
	};

	const coerceArg = (value: any): string => {
		if (value instanceof Error) {
			return `${value.name || "Error"}: ${value.message || ""}\n${value.stack || ""}`;
		}
		if (typeof value === "string") return value;
		if (typeof value === "number" || typeof value === "boolean") return String(value);
		if (value == null) return String(value);
		try {
			const seen = new Set<any>();
			const json = JSON.stringify(
				value,
				(_key, val) => {
					if (typeof val === "object" && val !== null) {
						if (seen.has(val)) return "[Circular]";
						seen.add(val);
					}
					return val;
				},
				0,
			);
			if (!json) return String(value);
			return json.length > 1000 ? `${json.slice(0, 1000)}…` : json;
		} catch {
			return String(value);
		}
	};

	const shouldLogToConsole = () => {
		const now = Date.now();
		if (now > g.__pryvConsoleBudget.resetAt) {
			g.__pryvConsoleBudget.resetAt = now + consoleWindowMs;
			g.__pryvConsoleBudget.count = 0;
			g.__pryvConsoleBudget.dropped = 0;
		}
		g.__pryvConsoleBudget.count += 1;
		if (g.__pryvConsoleBudget.count > consoleMaxPerWindow) {
			g.__pryvConsoleBudget.dropped += 1;
			return false;
		}
		return true;
	};

	const wrap = (level: "log" | "info" | "warn" | "error") => {
		const original = g.__pryvConsoleOriginals[level];
		console[level] = (...args: any[]) => {
			const safeArgs = args.map(coerceArg);
			try {
				void diagLog("console", {
					level,
					args: safeArgs,
				});
			} catch {
				// ignore
			}
			if (!g.__pryvConsoleSilenced && shouldLogToConsole()) {
				original(...safeArgs);
			} else if (!g.__pryvConsoleSilenced && g.__pryvConsoleBudget.dropped === 1) {
				original("[console] Dropping logs to protect Hermes console.");
			}
		};
	};

	wrap("log");
	wrap("info");
	wrap("warn");
	wrap("error");

	void diagLog("diagnostics.console_capture.installed", {
		dev: Boolean(__DEV__),
	});
}

function installGlobalErrorHandlers() {
	if (!DIAGNOSTICS_ENABLED) return;
	const g = globalThis as any;
	if (g.__pryvGlobalErrorHandlersInstalled) return;
	g.__pryvGlobalErrorHandlersInstalled = true;

	try {
		const errorUtils = (globalThis as any).ErrorUtils;
		if (errorUtils?.setGlobalHandler) {
			const defaultHandler = errorUtils.getGlobalHandler?.();
			errorUtils.setGlobalHandler((error: any, isFatal?: boolean) => {
				console.error("💥 [GLOBAL] Unhandled JS error", { isFatal, error });
				try {
					void diagLog("global.error", {
						isFatal,
						message: error?.message,
						name: error?.name,
						stack: error?.stack,
					});
				} catch {
					// ignore
				}
				if (typeof defaultHandler === "function") {
					defaultHandler(error, isFatal);
				}
			});
			console.log("🚀 [GLOBAL] ErrorUtils handler installed");
		} else {
			console.warn("⚠️ [GLOBAL] ErrorUtils not available");
		}
	} catch (err) {
		console.warn("⚠️ [GLOBAL] Failed to install ErrorUtils handler", err);
	}

	try {
		if (typeof (globalThis as any).addEventListener === "function") {
			(globalThis as any).addEventListener("unhandledrejection", (event: any) => {
				console.error("💥 [GLOBAL] Unhandled promise rejection", event?.reason || event);
				try {
					void diagLog("global.unhandled_rejection", {
						reason: event?.reason?.message || String(event?.reason || event),
						stack: event?.reason?.stack,
					});
				} catch {
					// ignore
				}
			});
			console.log("🚀 [GLOBAL] unhandledrejection listener installed");
		}
	} catch (err) {
		console.warn("⚠️ [GLOBAL] Failed to install unhandledrejection listener", err);
	}

	try {
		const proc = (globalThis as any).process;
		if (proc?.on) {
			proc.on("unhandledRejection", (reason: any) => {
				console.error("💥 [GLOBAL] process unhandledRejection", reason);
			});
			proc.on("uncaughtException", (error: any) => {
				console.error("💥 [GLOBAL] process uncaughtException", error);
			});
			console.log("🚀 [GLOBAL] process error handlers installed");
		}
	} catch (err) {
		console.warn("⚠️ [GLOBAL] Failed to install process handlers", err);
	}
}

function RootLayoutNav() {
	const router = useRouter();
	const segments = useSegments();
	const { isAuthenticated, error, refreshUser } = useAccount();
	const { colorScheme } = useTheme();

	useSpeechToTextPreload(isAuthenticated);

	useEffect(() => {
		if (DIAGNOSTICS_ENABLED) {
			installDiagnosticsConsoleCapture();
			installGlobalErrorHandlers();
		}
		console.log("🚀 [LAYOUT] RootLayoutNav mounted");
	}, []);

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
		const firstSegment = segments[0];
		const inAuthGroup = firstSegment === 'login';

		if (!isAuthenticated && !inAuthGroup) {
			console.log('🔒 [LAYOUT] Not authenticated, redirecting to login');
			router.replace('/login');
		} else if (isAuthenticated && inAuthGroup) {
			console.log('✅ [LAYOUT] Authenticated, redirecting to chat');
			router.replace('/chat');
		}
	}, [isAuthenticated, router, segments]);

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
				<Stack.Screen name="chat" />
				<Stack.Screen name="manage" />
				<Stack.Screen name="diagnostics" />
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
			console.log("🚀 [LAYOUT] Fonts loaded, hiding splash");
			SplashScreen.hideAsync();
		} else {
			console.log("🚀 [LAYOUT] Fonts not loaded yet");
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
