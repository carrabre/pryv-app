import { createThirdwebClient, getContract } from "thirdweb";
import { base, baseSepolia } from "thirdweb/chains";
import { setThirdwebDomains } from "thirdweb/utils";

const clientId = process.env.EXPO_PUBLIC_THIRDWEB_CLIENT_ID!;

if (!clientId) {
  throw new Error(
    "Missing EXPO_PUBLIC_THIRDWEB_CLIENT_ID - make sure to set it in your .env file"
  );
}

export const client = createThirdwebClient({
  clientId,
});

export const chain = baseSepolia;

export const contract = getContract({
  client,
  address: "0x0000000000000000000000000000000000000006",
  chain,
});

export const usdcContract = getContract({
  address: "0x0000000000000000000000000000000000000007",
  chain: base,
  client,
});
