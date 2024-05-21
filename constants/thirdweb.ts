import { createThirdwebClient, getContract } from "thirdweb";
import { baseSepolia } from "thirdweb/chains";

export const client = createThirdwebClient({
	clientId: "c0235bde0f26718b6d5ccdf7dd550846",
});

export const chain = baseSepolia;

export const contract = getContract({
	client,
	address: "0x0000000000000000000000000000000000000006",
	chain,
});
