type WalletSignerAccount = {
	address?: string | null;
	signMessage?: unknown;
} | null | undefined;

export type WalletBootstrapState = {
	hasResolvedWalletBootstrap: boolean;
	isWalletAutoConnecting: boolean;
	shouldRecoverStaleSession: boolean;
};

export function hasWalletSigner(account: WalletSignerAccount): boolean {
	return Boolean(
		account?.address?.trim() && typeof account?.signMessage === "function",
	);
}

export function getWalletBootstrapState(args: {
	hasHydratedSession: boolean;
	hasRestoredAuthenticatedSession: boolean;
	hasWalletSigner: boolean;
	hasAutoConnectAttemptFinished: boolean;
	isAutoConnectInProgress: boolean;
	isRecoveringStaleSession: boolean;
}): WalletBootstrapState {
	if (!args.hasHydratedSession) {
		return {
			hasResolvedWalletBootstrap: false,
			isWalletAutoConnecting: false,
			shouldRecoverStaleSession: false,
		};
	}

	if (!args.hasRestoredAuthenticatedSession) {
		return {
			hasResolvedWalletBootstrap: true,
			isWalletAutoConnecting: false,
			shouldRecoverStaleSession: false,
		};
	}

	if (args.hasWalletSigner) {
		return {
			hasResolvedWalletBootstrap: true,
			isWalletAutoConnecting: false,
			shouldRecoverStaleSession: false,
		};
	}

	if (args.isRecoveringStaleSession) {
		return {
			hasResolvedWalletBootstrap: false,
			isWalletAutoConnecting: false,
			shouldRecoverStaleSession: false,
		};
	}

	if (
		args.isAutoConnectInProgress ||
		!args.hasAutoConnectAttemptFinished
	) {
		return {
			hasResolvedWalletBootstrap: false,
			isWalletAutoConnecting: true,
			shouldRecoverStaleSession: false,
		};
	}

	return {
		hasResolvedWalletBootstrap: false,
		isWalletAutoConnecting: false,
		shouldRecoverStaleSession: true,
	};
}
