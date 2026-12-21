/**
 * Two-factor helpers with no server imports, so client components can use them
 * (typescript-template#161, from career-manager's ADR-0076).
 */
export const TWO_FACTOR_PAGE = "/two-factor";
export { TWO_FACTOR_SETUP_PATH as TWO_FACTOR_SETUP_PAGE } from "@app/shared/api";

/** A same-origin path, or the dashboard: "//host" and "/\\host" would leave the site. */
export function safeNextPath(next: string | null | undefined, fallback = "/dashboard"): string {
	return next?.startsWith("/") && !next.startsWith("//") && !next.startsWith("/\\")
		? next
		: fallback;
}

/** The base32 secret in an `otpauth://` URI, grouped in fours for typing in by hand. */
export function totpSecretFromUri(uri: string): string | null {
	try {
		const secret = new URL(uri).searchParams.get("secret");
		return secret ? secret.replace(/(.{4})(?=.)/g, "$1 ") : null;
	} catch {
		return null;
	}
}

/** The sign-in challenge failed in a way that typing again can't fix. */
export function challengeIsOver(code: string | undefined): boolean {
	return code === "INVALID_TWO_FACTOR_COOKIE" || code === "TOO_MANY_ATTEMPTS_REQUEST_NEW_CODE";
}

/** A sentence for each error the two-factor endpoints return. */
export function twoFactorErrorMessage(code: string | undefined, usingBackupCode: boolean): string {
	switch (code) {
		case "INVALID_CODE":
			return "That code didn't work. Codes change every 30 seconds, so enter the one showing now.";
		case "INVALID_BACKUP_CODE":
			return "That backup code didn't work. Each backup code works only once.";
		case "INVALID_TWO_FACTOR_COOKIE":
			return "This sign-in timed out. Sign in again.";
		case "TOO_MANY_ATTEMPTS_REQUEST_NEW_CODE":
			return "Too many wrong codes for this sign-in. Sign in again to try once more.";
		case "ACCOUNT_TEMPORARILY_LOCKED":
			return "Too many wrong codes. Two-factor sign-in is locked for 15 minutes.";
		default:
			return usingBackupCode
				? "That backup code didn't work."
				: "That code didn't work. Check your authenticator app and try again.";
	}
}
