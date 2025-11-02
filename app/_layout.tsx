import {
	DarkTheme,
	DefaultTheme,
	ThemeProvider as NavigationThemeProvider,
} from "@react-navigation/native";
import { useFonts } from "expo-font";
import { Stack, useRouter, useSegments } from "expo-router";
import * as SplashScreen from "expo-splash-screen";
import { useEffect } from "react";
import { ThirdwebProvider } from "thirdweb/react";
import Toast from "react-native-toast-message";

import { StatusBar } from "react-native";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { Colors } from "../constants/Colors";
import { AccountProvider, useAccount } from "@/providers/AccountProvider";
import { ThemeProvider, useTheme } from "@/providers/ThemeProvider";

// Prevent the splash screen from auto-hiding before asset loading is complete.
SplashScreen.preventAutoHideAsync();

function RootLayoutNav() {
	const router = useRouter();
	const segments = useSegments();
	const { isAuthenticated } = useAccount();
	const { colorScheme } = useTheme();

	useEffect(() => {
		const inAuthGroup = segments[0] === 'login';

		if (!isAuthenticated && !inAuthGroup) {
			// Redirect to login if not authenticated
			console.log('🔒 [LAYOUT] Not authenticated, redirecting to login');
			router.replace('/login');
		} else if (isAuthenticated && inAuthGroup) {
			// Redirect to chat if authenticated
			console.log('✅ [LAYOUT] Authenticated, redirecting to chat');
			router.replace('/chat');
		}
	}, [isAuthenticated]);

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
		return null;
	}

	return (
		<GestureHandlerRootView style={{ flex: 1 }}>
			<ThirdwebProvider>
				<AccountProvider>
					<ThemeProvider>
						<RootLayoutNav />
						<Toast />
					</ThemeProvider>
				</AccountProvider>
			</ThirdwebProvider>
		</GestureHandlerRootView>
	);
}
