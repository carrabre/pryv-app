import { Image, Pressable, StyleSheet, Text, View } from "react-native";
import { useOnchainAssets } from "@/hooks/useOnchainAssets";
import { useThemeColor } from "@/hooks/useThemeColor";
import { formatAddress } from "@/utils/formatAddress";
import type { NftInfo } from "@/hooks/useOnchainAssets";
import { getPryvToken } from "@/constants/rewards";
import { LottieLoading } from "./LottieLoading";
import { hapticLight } from "@/utils/haptics";

export function RewardsCard() {
	const card = useThemeColor({}, "card");
	const border = useThemeColor({}, "border");
	const text = useThemeColor({}, "text");
	const subtext = useThemeColor({}, "subtext");
	const brandBlue = useThemeColor({}, "brandBlue");
	const errorColor = useThemeColor({}, "destructive");

	const { token, nfts, loading, error, refresh, hasAccount } = useOnchainAssets();
	const showConnectPrompt = !loading && !hasAccount;
	const tokenConfigured = Boolean(getPryvToken());
	const tokenValue = token?.formatted ?? (tokenConfigured ? "—" : "Not configured");

	return (
		<View style={[styles.card, { backgroundColor: card, borderColor: border }]}>
			<View style={styles.header}>
				<View>
					<Text style={[styles.title, { color: text }]}>Rewards</Text>
					<Text style={[styles.subtitle, { color: subtext }]}>
						View your points and membership NFTs
					</Text>
				</View>
				<Pressable
					style={[styles.refreshButton, { borderColor: border }]}
					disabled={loading}
					onPress={() => {
						hapticLight();
						refresh();
					}}
					hitSlop={8}
				>
					{loading ? (
						<LottieLoading size={24} />
					) : (
						<Text style={[styles.refreshLabel, { color: brandBlue }]}>Refresh</Text>
					)}
				</Pressable>
			</View>

			{error ? <Text style={[styles.errorText, { color: errorColor }]}>{error}</Text> : null}

			{showConnectPrompt ? (
				<Text style={[styles.emptyState, { color: subtext }]}>
					Connect a wallet to load rewards.
				</Text>
			) : (
				<View style={styles.grid}>
					<AssetTile
						label="Points"
						value={tokenValue}
						meta={token?.symbol}
						footer={token?.address ? formatAddress(token.address) : undefined}
						imageUri={undefined}
						textColor={text}
						subtextColor={subtext}
						borderColor={border}
						backgroundColor={card}
					/>
					<NftTile
						label="Basic NFT"
						item={nfts.basic}
						textColor={text}
						subtextColor={subtext}
						borderColor={border}
						backgroundColor={card}
					/>
					<NftTile
						label="Pro NFT"
						item={nfts.pro}
						textColor={text}
						subtextColor={subtext}
						borderColor={border}
						backgroundColor={card}
					/>
				</View>
			)}
		</View>
	);
}

function NftTile({
	label,
	item,
	...rest
}: {
	label: string;
	item: NftInfo | null;
	textColor: string;
	subtextColor: string;
	borderColor: string;
	backgroundColor: string;
}) {
	if (!item) {
		return (
			<AssetTile
				label={label}
				value="Not configured"
				textColor={rest.textColor}
				subtextColor={rest.subtextColor}
				borderColor={rest.borderColor}
				backgroundColor={rest.backgroundColor}
			/>
		);
	}

	const owned = item.balance > 0n;
	return (
		<AssetTile
			label={label}
			value={owned ? "Owned" : "Not owned"}
			meta={owned ? "1 of 1" : "—"}
			footer={item.address ? formatAddress(item.address) : undefined}
			imageUri={item.image}
			{...rest}
		/>
	);
}

type AssetTileProps = {
	label: string;
	value: string;
	meta?: string | null;
	footer?: string;
	imageUri?: string | null;
	textColor: string;
	subtextColor: string;
	borderColor: string;
	backgroundColor: string;
};

function AssetTile({
	label,
	value,
	meta,
	footer,
	imageUri,
	textColor,
	subtextColor,
	borderColor,
	backgroundColor,
}: AssetTileProps) {
	return (
		<View style={[styles.tile, { borderColor, backgroundColor }]}>
			<Text style={[styles.tileLabel, { color: subtextColor }]}>{label}</Text>
			<View style={styles.tileRow}>
				{imageUri ? <Image source={{ uri: imageUri }} style={styles.image} /> : null}
				<View>
					<Text style={[styles.tileValue, { color: textColor }]}>{value}</Text>
					{meta ? <Text style={[styles.tileMeta, { color: subtextColor }]}>{meta}</Text> : null}
				</View>
			</View>
			{footer ? <Text style={[styles.tileFooter, { color: subtextColor }]}>{footer}</Text> : null}
		</View>
	);
}

const styles = StyleSheet.create({
	card: {
		borderWidth: 1,
		borderRadius: 16,
		padding: 16,
		gap: 16,
	},
	header: {
		flexDirection: "row",
		alignItems: "center",
		justifyContent: "space-between",
	},
	title: {
		fontSize: 16,
		fontWeight: "600",
	},
	subtitle: {
		fontSize: 13,
	},
	refreshButton: {
		borderWidth: 1,
		borderRadius: 999,
		paddingVertical: 6,
		paddingHorizontal: 12,
		minWidth: 88,
		alignItems: "center",
		justifyContent: "center",
	},
	refreshLabel: {
		fontSize: 13,
		fontWeight: "600",
	},
	errorText: {
		fontSize: 13,
	},
	emptyState: {
		fontSize: 13,
	},
	grid: {
		flexDirection: "row",
		flexWrap: "wrap",
		gap: 12,
	},
	tile: {
		flex: 1,
		minWidth: 140,
		borderWidth: 1,
		borderRadius: 12,
		padding: 12,
		gap: 8,
	},
	tileLabel: {
		fontSize: 12,
		textTransform: "uppercase",
		letterSpacing: 0.8,
	},
	tileRow: {
		flexDirection: "row",
		alignItems: "center",
		gap: 12,
	},
	image: {
		width: 40,
		height: 40,
		borderRadius: 8,
	},
	tileValue: {
		fontSize: 18,
		fontWeight: "700",
	},
	tileMeta: {
		fontSize: 13,
	},
	tileFooter: {
		fontSize: 12,
	},
});
