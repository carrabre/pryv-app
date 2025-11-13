import { createThirdwebClient, defineChain, type ThirdwebClient } from "thirdweb";
import { base, baseSepolia, type Chain } from "thirdweb/chains";
import { getChainId, getRpcUrl } from "@/constants/rewards";

const CHAIN_MAP: Record<number, Chain> = {
	[base.id]: base,
	[baseSepolia.id]: baseSepolia,
};

let cachedClient: ThirdwebClient | null = null;

export function getClient(): ThirdwebClient {
	if (cachedClient) {
		return cachedClient;
	}

	const clientId = process.env.EXPO_PUBLIC_THIRDWEB_CLIENT_ID;
	if (!clientId) {
		throw new Error(
			"Missing EXPO_PUBLIC_THIRDWEB_CLIENT_ID - make sure to set it in your .env file",
		);
	}

	cachedClient = createThirdwebClient({ clientId });
	return cachedClient;
}

const DEFAULT_CHAIN = base;

function applyCustomRpc(chain: Chain, rpcUrl: string): Chain {
	return {
		...chain,
		rpc: rpcUrl,
	};
}

export function getChain(): Chain {
	const requestedId = getChainId();
	const rpcUrl = getRpcUrl();
	const knownChain = CHAIN_MAP[requestedId];

	if (rpcUrl) {
		if (knownChain) {
			return applyCustomRpc(knownChain, rpcUrl);
		}
		return defineChain({
			id: requestedId,
			name: `Chain ${requestedId}`,
			rpc: rpcUrl,
			nativeCurrency: DEFAULT_CHAIN.nativeCurrency,
			blockExplorers: DEFAULT_CHAIN.blockExplorers,
		});
	}

	if (knownChain) {
		return knownChain;
	}

	return defineChain({
		id: requestedId,
		name: `Chain ${requestedId}`,
		rpc: DEFAULT_CHAIN.rpc,
		nativeCurrency: DEFAULT_CHAIN.nativeCurrency,
		blockExplorers: DEFAULT_CHAIN.blockExplorers,
	});
}

export const client = getClient();
export const chain = getChain();
