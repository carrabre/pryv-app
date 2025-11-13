export type Tier = "basic" | "pro";

export type TierConfig = {
	address: string | null;
	tokenId: string;
};

const DEFAULT_CHAIN_ID = 8453; // Base mainnet fallback

function sanitizeEnv(value: string | undefined) {
	return value?.trim() || null;
}

export function getChainId(): number {
	const raw = sanitizeEnv(process.env.EXPO_PUBLIC_CHAIN_ID);
	if (!raw) {
		return DEFAULT_CHAIN_ID;
	}
	const parsed = Number(raw);
	return Number.isFinite(parsed) && parsed > 0 ? parsed : DEFAULT_CHAIN_ID;
}

export function getRpcUrl(): string | null {
	return sanitizeEnv(process.env.EXPO_PUBLIC_RPC_URL);
}

export function getPryvToken(): string | null {
	return sanitizeEnv(process.env.EXPO_PUBLIC_PRYV_TOKEN_ADDRESS);
}

export function getTierConfig(): Record<Tier, TierConfig> {
	const shared = sanitizeEnv(process.env.EXPO_PUBLIC_TIER_NFT_ADDRESS);
	const basicAddress =
		sanitizeEnv(process.env.EXPO_PUBLIC_BASIC_NFT_ADDRESS) || shared;
	const proAddress =
		sanitizeEnv(process.env.EXPO_PUBLIC_PRO_NFT_ADDRESS) || shared;

	return {
		basic: {
			address: basicAddress,
			tokenId: process.env.EXPO_PUBLIC_BASIC_TOKEN_ID || "0",
		},
		pro: {
			address: proAddress,
			tokenId: process.env.EXPO_PUBLIC_PRO_TOKEN_ID || "1",
		},
	};
}
