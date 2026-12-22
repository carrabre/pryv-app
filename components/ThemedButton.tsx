import { useThemeColor } from "@/hooks/useThemeColor";
import {
	type PressableProps,
	StyleSheet,
	TouchableOpacity,
} from "react-native";
import { ThemedText } from "./ThemedText";
import { LottieLoading } from "@/components/LottieLoading";
import { hapticLight } from "@/utils/haptics";

export type ThemedButtonProps = {
	lightColor?: string;
	darkColor?: string;
	onPress?: PressableProps["onPress"];
	title: string;
	loading?: boolean;
	loadingTitle?: string;
	variant?: "primary" | "secondary";
};

export function ThemedButton(props: ThemedButtonProps) {
	const variant = props.variant ?? "primary";
	const bg = useThemeColor(
		{ light: props.lightColor, dark: props.darkColor },
		"tint",
	);
	const textInverted = useThemeColor(
		{ light: props.lightColor, dark: props.darkColor },
		"textInverted",
	);
	const text = useThemeColor(
		{ light: props.lightColor, dark: props.darkColor },
		"text",
	);
	const textColor = variant === "secondary" ? text : textInverted;
	return (
		<TouchableOpacity
			disabled={props.loading}
			activeOpacity={0.5}
			style={[
				styles.button,
				{
					borderColor: variant === "secondary" ? bg : "transparent",
					borderWidth: variant === "secondary" ? 1 : 0,
					backgroundColor: variant === "secondary" ? "transparent" : bg,
				},
			]}
			onPress={(e) => {
				hapticLight();
				props.onPress?.(e);
			}}
		>
			{props.loading && (
				<LottieLoading size={20} />
			)}
			<ThemedText type="defaultSemiBold" style={{ color: textColor }}>
				{props.loading ? props.loadingTitle : props.title}
			</ThemedText>
		</TouchableOpacity>
	);
}

const styles = StyleSheet.create({
	button: {
		flex: 1,
		flexDirection: "row",
		gap: 8,
		padding: 12,
		borderRadius: 100,
		justifyContent: "center",
		alignItems: "center",
	},
});
