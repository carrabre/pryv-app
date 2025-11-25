import { useCallback, useEffect, useMemo, useState } from "react";
import { getContract, readContract } from "thirdweb";
import { useActiveAccount } from "thirdweb/react";
import { getClient, getChain } from "@/lib/thirdweb";
import { getPryvToken, getTierConfig, type Tier, type TierConfig } from "@/constants/rewards";

const ERC20_ABI = [
	{ type: "function", name: "symbol", stateMutability: "view", inputs: [], outputs: [{ type: "string", name: "" }] },
	{ type: "function", name: "decimals", stateMutability: "view", inputs: [], outputs: [{ type: "uint8", name: "" }] },
	{
		type: "function",
		name: "balanceOf",
		stateMutability: "view",
		inputs: [{ name: "account", type: "address" }],
		outputs: [{ type: "uint256", name: "" }],
	},
] as const;

const ERC1155_ABI = [
	{
		type: "function",
		name: "balanceOf",
		stateMutability: "view",
		inputs: [
			{ name: "account", type: "address" },
			{ name: "id", type: "uint256" },
		],
		outputs: [{ type: "uint256", name: "" }],
	},
	{
		type: "function",
		name: "uri",
		stateMutability: "view",
		inputs: [{ name: "id", type: "uint256" }],
		outputs: [{ type: "string", name: "" }],
	},
	{
		type: "function",
		name: "tokenURI",
		stateMutability: "view",
		inputs: [{ name: "id", type: "uint256" }],
		outputs: [{ type: "string", name: "" }],
	},
] as const;

export type TokenInfo = {
	symbol: string;
	decimals: number;
	rawBalance: bigint;
	formatted: string;
	address: string;
};

export type NftInfo = {
	tier: Tier;
	address: string;
	tokenId: string;
	balance: bigint;
	image?: string | null;
};

type HookState = {
	loading: boolean;
	error: string | null;
	token: TokenInfo | null;
	nfts: Record<Tier, NftInfo | null>;
};

const createInitialState = (): HookState => ({
	loading: false,
	error: null,
	token: null,
	nfts: { basic: null, pro: null },
});

const metadataCache = new Map<string, string | null>();

export function useOnchainAssets() {
	const account = useActiveAccount();
	const [state, setState] = useState<HookState>(createInitialState);
	const [refreshKey, setRefreshKey] = useState(0);

	const client = useMemo(() => getClient(), []);
	const chain = useMemo(() => getChain(), []);

	const load = useCallback(async () => {
		if (!account?.address) {
			setState(createInitialState());
			return;
		}

		setState((prev) => ({ ...prev, loading: true, error: null }));

		try {
			const [tokenInfo, nftMap] = await Promise.all([
				loadToken(client, chain, account.address),
				loadTiers(client, chain, account.address),
			]);
			setState({
				loading: false,
				error: null,
				token: tokenInfo,
				nfts: nftMap,
			});
		} catch (error) {
			console.error("[useOnchainAssets]", error);
			setState((prev) => ({
				...prev,
				loading: false,
				error: error instanceof Error ? error.message : String(error),
			}));
		}
	}, [account?.address, chain, client]);

	useEffect(() => {
		load();
	}, [load, refreshKey]);

	return {
		...state,
		hasAccount: Boolean(account?.address),
		refresh: () => setRefreshKey((value) => value + 1),
	};
}

async function loadToken(client: ReturnType<typeof getClient>, chain: ReturnType<typeof getChain>, address: string) {
	const tokenAddress = getPryvToken();
	if (!tokenAddress) {
		return null;
	}

	const contract = getContract({ client, chain, address: tokenAddress, abi: ERC20_ABI });
	const [symbol, decimals, rawBalance] = await Promise.all([
		readContract({ contract, method: "symbol", params: [] }).catch(() => "PRYV"),
		readContract({ contract, method: "decimals", params: [] }).catch(() => 18),
		readContract({ contract, method: "balanceOf", params: [address] }).catch(() => 0n),
	]);

	const decimalsNumber = Number(decimals ?? 18);
	const rawBigInt = BigInt(rawBalance as bigint | number | string);

	return {
		address: tokenAddress,
		symbol: String(symbol || "PRYV"),
		decimals: decimalsNumber,
		rawBalance: rawBigInt,
		formatted: formatTokenAmount(rawBigInt, decimalsNumber),
	};
}

async function loadTiers(client: ReturnType<typeof getClient>, chain: ReturnType<typeof getChain>, address: string) {
	const tiers = getTierConfig();
	const entries = await Promise.all(
		(Object.entries(tiers) as [Tier, TierConfig][]).map(async ([tier, cfg]) => {
			if (!cfg.address) {
				return [tier, null] as const;
			}

			const contract = getContract({ client, chain, address: cfg.address, abi: ERC1155_ABI });
			const id = BigInt(cfg.tokenId);
			const balance = await readContract({
				contract,
				method: "balanceOf",
				params: [address, id],
			}).catch(() => 0n);
			const balanceBigInt = BigInt(balance as bigint | number | string);

			const cacheKey = `${cfg.address}-${cfg.tokenId}`;
			let image: string | null;

			if (metadataCache.has(cacheKey)) {
				image = metadataCache.get(cacheKey) ?? null;
			} else {
				const rawUri = await readNftUri(contract, id);
				const metadataUrl = rawUri ? rawUri.replace("{id}", toPaddedHex(cfg.tokenId)) : null;
				image = metadataUrl
					? await fetch(metadataUrl)
							.then((res) => (res.ok ? res.json() : null))
							.then((json) => normalizeUri(json?.image))
							.catch(() => null)
					: null;

				metadataCache.set(cacheKey, image ?? null);
			}

			return [
				tier,
				{
					tier,
					address: cfg.address,
					tokenId: cfg.tokenId,
					balance: balanceBigInt,
					image,
				} satisfies NftInfo,
			] as const;
		}),
	);

	return Object.fromEntries(entries) as Record<Tier, NftInfo | null>;
}

async function readNftUri(
	contract: ReturnType<typeof getContract<typeof ERC1155_ABI>>,
	id: bigint,
) {
	const methods: Array<() => Promise<string>> = [
		() => readContract({ contract, method: "uri", params: [id] }) as Promise<string>,
		() => readContract({ contract, method: "tokenURI", params: [id] }) as Promise<string>,
		() => readContract({ contract, method: "uri", params: [0n] }) as Promise<string>,
	];

	for (const attempt of methods) {
		try {
			const uri = await attempt();
			const normalized = normalizeUri(String(uri || ""));
			if (normalized) {
				return normalized;
			}
		} catch (err) {
			console.warn("[useOnchainAssets] Failed to read NFT URI", err);
		}
	}

	return null;
}

function formatTokenAmount(raw: bigint, decimals: number) {
	if (decimals <= 0) {
		return raw.toString();
	}

	const base = 10n ** BigInt(decimals);
	const whole = raw / base;
	const fraction = raw % base;
	const fractionStr = fraction.toString().padStart(decimals, "0").slice(0, 4).replace(/0+$/, "");
	const withSeparators = whole.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");

	return fractionStr ? `${withSeparators}.${fractionStr}` : withSeparators;
}

function toPaddedHex(id: string) {
	return BigInt(id).toString(16).padStart(64, "0");
}

function normalizeUri(uri?: string | null) {
	if (!uri) {
		return null;
	}
	if (uri.startsWith("ipfs://")) {
		return `https://ipfs.io/ipfs/${uri.replace("ipfs://", "")}`;
	}
	return uri;
}
