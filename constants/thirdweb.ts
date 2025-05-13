import { createThirdwebClient, getContract } from "thirdweb";
import { base, baseSepolia } from "thirdweb/chains";

const clientId = process.env.EXPO_PUBLIC_THIRDWEB_CLIENT_ID!;

if (!clientId) {
	throw new Error(
		"Missing EXPO_PUBLIC_THIRDWEB_CLIENT_ID - make sure to set it in your .env file",
	);
}

export const client = createThirdwebClient({
	clientId,
});

export const chain = base;

export const contract = getContract({
	client,
	address: "0x0000000000000000000000000000000000000006",
	chain: baseSepolia,
});

export const usdcContract = getContract({
	address: "0x0000000000000000000000000000000000000007",
	chain: base,
	client,
});
