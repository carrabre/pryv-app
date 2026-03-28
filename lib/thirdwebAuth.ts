import type { ThirdwebClient } from "thirdweb";

const THIRDWEB_IN_APP_WALLET_BASE_URL = "https://embedded-wallet.thirdweb.com";
const THIRDWEB_EMAIL_LOGIN_PATH = "/api/2024-05-05/login/email";
const THIRDWEB_EMAIL_REQUEST_TIMEOUT_MS = 15000;
const BUNDLE_ID_PATTERN = /Unauthorized Bundle ID:\s*([A-Za-z0-9._-]+)/i;

export const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export type ThirdwebAuthErrorDetails = {
	bundleId?: string;
	code?: string;
	message?: string;
	rawMessage?: string;
	status?: number;
};

type ThirdwebAuthErrorInput = ThirdwebAuthErrorDetails & {
	bodyText?: string;
	payload?: unknown;
};

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null;
}

function extractPayloadError(payload: unknown) {
	if (!isRecord(payload)) {
		return {};
	}

	const details = isRecord(payload.details) ? payload.details : undefined;
	const codeCandidates = [
		payload.code,
		payload.errorCode,
		details?.code,
		details?.errorCode,
	];
	const messageCandidates = [
		payload.message,
		payload.error,
		details?.message,
		details?.error,
	];

	return {
		code: codeCandidates.find((value) => typeof value === "string") as string | undefined,
		message: messageCandidates.find((value) => typeof value === "string") as
			| string
			| undefined,
	};
}

function cleanThirdwebMessage(message?: string) {
	return message?.replace(/^Something went wrong:\s*/i, "").trim();
}

export function isValidEmailAddress(email: string) {
	return EMAIL_REGEX.test(email.trim());
}

export function normalizeThirdwebAuthError(error: unknown): ThirdwebAuthErrorDetails {
	const details: ThirdwebAuthErrorDetails = {};

	if (isRecord(error)) {
		const payload = "payload" in error ? error.payload : undefined;
		const payloadError = extractPayloadError(payload);
		const bodyText = typeof error.bodyText === "string" ? error.bodyText : undefined;
		const status = typeof error.status === "number" ? error.status : undefined;
		const code = typeof error.code === "string" ? error.code : payloadError.code;
		const rawMessageCandidate =
			(typeof error.rawMessage === "string" && error.rawMessage) ||
			payloadError.message ||
			bodyText ||
			(typeof error.message === "string" ? error.message : undefined);
		const rawMessage = cleanThirdwebMessage(rawMessageCandidate);

		details.status = status;
		details.code = code;
		details.rawMessage = rawMessage;
		details.message = rawMessage;
	} else if (typeof error === "string") {
		const rawMessage = cleanThirdwebMessage(error);
		details.rawMessage = rawMessage;
		details.message = rawMessage;
	} else {
		details.message = undefined;
		details.rawMessage = undefined;
	}

	const bundleIdMatch = details.rawMessage?.match(BUNDLE_ID_PATTERN);
	if (bundleIdMatch) {
		details.bundleId = bundleIdMatch[1];
	}

	return details;
}

export function getFriendlyThirdwebAuthErrorMessage(
	error: ThirdwebAuthErrorDetails | unknown,
	fallback = "Unable to continue right now. Please try again."
) {
	const details = normalizeThirdwebAuthError(error);
	const rawMessage = details.rawMessage || "";

	if (details.bundleId) {
		return `Thirdweb sign-in is blocked for bundle ID ${details.bundleId}. Add it to the allowed bundle IDs for this client and try again.`;
	}

	if (
		/network request failed|failed to fetch|fetch failed|internet connection appears to be offline|load failed/i.test(
			rawMessage
		)
	) {
		return "Cannot reach Thirdweb right now. Check your internet connection and try again.";
	}

	if (
		details.status === 408 ||
		/aborterror|timed out|timeout/i.test(rawMessage)
	) {
		return "Timed out reaching Thirdweb. Check your internet connection and try again.";
	}

	if (
		/EXPO_PUBLIC_THIRDWEB_CLIENT_ID|client id/i.test(rawMessage) &&
		/missing|invalid|required|configured/i.test(rawMessage)
	) {
		return "Sign-in is unavailable because the Thirdweb client is not configured.";
	}

	if (details.status === 429 || /rate limit|too many/i.test(rawMessage)) {
		return "Too many sign-in attempts. Wait a moment and try again.";
	}

	if (
		details.status !== undefined &&
		details.status >= 500
	) {
		return "Thirdweb is having trouble right now. Please try again in a moment.";
	}

	if (/Failed to verify verification code/i.test(rawMessage)) {
		return "That code did not work. Check the email and try again.";
	}

	if (rawMessage && rawMessage !== "Failed to send verification code") {
		return rawMessage;
	}

	return fallback;
}

export async function sendEmailCode(
	authClient: Pick<ThirdwebClient, "clientId">,
	email: string
) {
	const normalizedEmail = email.trim();
	if (!isValidEmailAddress(normalizedEmail)) {
		throw new Error("Enter a valid email address to receive a sign-in code.");
	}

	const clientId =
		typeof authClient.clientId === "string" ? authClient.clientId.trim() : "";
	if (!clientId) {
		throw new Error(
			"Sign-in is unavailable because the Thirdweb client is not configured."
		);
	}

	const requestUrl = `${THIRDWEB_IN_APP_WALLET_BASE_URL}${THIRDWEB_EMAIL_LOGIN_PATH}?clientId=${encodeURIComponent(
		clientId
	)}`;
	const controller = new AbortController();
	const timeoutId = setTimeout(() => controller.abort(), THIRDWEB_EMAIL_REQUEST_TIMEOUT_MS);

	try {
		const response = await fetch(requestUrl, {
			method: "POST",
			headers: {
				"Content-Type": "application/json",
				"x-client-id": clientId,
			},
			body: JSON.stringify({
				email: normalizedEmail,
			}),
			signal: controller.signal,
		});

		if (!response.ok) {
			const bodyText = await response.text();
			let payload: unknown;
			try {
				payload = bodyText ? JSON.parse(bodyText) : undefined;
			} catch {
				payload = undefined;
			}

			const requestError: ThirdwebAuthErrorInput = {
				status: response.status,
				payload,
				bodyText,
			};

			throw requestError;
		}
	} catch (error) {
		const details = normalizeThirdwebAuthError(error);
		const wrappedError = new Error(
			getFriendlyThirdwebAuthErrorMessage(
				details,
				"Unable to send a verification code right now. Please try again."
			)
		) as Error & ThirdwebAuthErrorDetails;
		wrappedError.bundleId = details.bundleId;
		wrappedError.code = details.code;
		wrappedError.rawMessage = details.rawMessage;
		wrappedError.status = details.status;
		throw wrappedError;
	} finally {
		clearTimeout(timeoutId);
	}
}
