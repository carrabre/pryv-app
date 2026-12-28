// The only place that decides which screen a system link opens. app/_layout.tsx handles what else a
// link does (billing refresh, the payment-cancelled alert) and does not navigate for it.
const PANEL_LINKS: Record<string, string> = {
	"payment/success": "subscription",
	close: "subscription",
	"stripe-success": "subscription",
	manage: "account",
};

export function redirectSystemPath({ path, initial }: { path: string; initial: boolean }): string | null {
	// pryvapp://manage?x=1 -> "manage", "?x=1"
	const [, rawTarget, query] = /^(?:[a-z][a-z0-9+.-]*:\/\/)?\/*([^?#]*)(\?[^#]*)?/i.exec(path) ?? [];
	const target = (rawTarget ?? "").replace(/\/+$/, "").toLowerCase();

	// Development builds only: the self-test route (app/dev-self-test.tsx).
	if (__DEV__ && target === "dev-self-test") {
		return path;
	}
	if (Object.prototype.hasOwnProperty.call(PANEL_LINKS, target)) {
		return `/chat?panel=${PANEL_LINKS[target]}`;
	}
	if (target === "chat") {
		return __DEV__ && query ? `/chat${query}` : "/chat";
	}
	// These change nothing on screen by themselves: the browser sign-in returning to the app, which
	// lib/auth/signIn.ts finishes, and a cancelled payment, which shows an alert.
	if (!initial && (target === "sso-callback" || target === "payment/cancel" || target === "stripe-cancel")) {
		return null;
	}

	// redirect all other system links to the root path
	return "/";
}
