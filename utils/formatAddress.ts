export function formatAddress(address?: string | null, visibleChars = 4) {
	if (!address) {
		return "";
	}

	const normalized = address.trim();
	if (normalized.length <= visibleChars * 2 + 2) {
		return normalized;
	}

	return `${normalized.slice(0, visibleChars + 2)}...${normalized.slice(-visibleChars)}`;
}
