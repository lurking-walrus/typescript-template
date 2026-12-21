/**
 * Self-serve account deletion: the rules the server and the settings form share (ADR-0031).
 * Pure (no database, no better-auth), so the form can never accept something the server then
 * refuses, and every rule is tested without a database.
 */

/** The word typed to confirm. Exact match, case-sensitive: a deliberate act. */
export const DELETE_CONFIRMATION_WORD = "DELETE";

/**
 * How recent the sign-in must be to stand in for a password, for an account that has none
 * (Google or Apple only). The same five minutes as changing two-factor without a password
 * (FRESH_SIGN_IN_SECONDS in ./two-factor.ts; a test keeps them equal).
 */
export const REAUTH_FRESH_SECONDS = 5 * 60;

/** The better-auth route (under /api/auth) that deletes the account. */
export const ACCOUNT_DELETION_PATH = "/account/delete";

export type AccountDeletionRequest = {
	confirm?: string | null;
	password?: string | null;
	/** Six-digit authenticator code, or a backup code. */
	code?: string | null;
};

export type AccountDeletionFacts = {
	hasPassword: boolean;
	twoFactorEnabled: boolean;
	/** Milliseconds since the current session was created. */
	sessionAgeMs: number;
};

export function sessionIsFresh(sessionAgeMs: number): boolean {
	return sessionAgeMs >= 0 && sessionAgeMs <= REAUTH_FRESH_SECONDS * 1000;
}

export type DeletionRefusal = {
	code:
		| "CONFIRMATION_REQUIRED"
		| "PASSWORD_REQUIRED"
		| "REAUTH_REQUIRED"
		| "TWO_FACTOR_CODE_REQUIRED";
	message: string;
};

/**
 * What is MISSING from a request, in the order a person meets it. Null means "go on and
 * verify the password and the code"; the server still checks both itself.
 */
export function deletionRequestRefusal(
	req: AccountDeletionRequest,
	facts: AccountDeletionFacts,
): DeletionRefusal | null {
	if ((req.confirm ?? "").trim() !== DELETE_CONFIRMATION_WORD) {
		return {
			code: "CONFIRMATION_REQUIRED",
			message: `Type ${DELETE_CONFIRMATION_WORD} to confirm. Nothing was deleted.`,
		};
	}
	if (facts.hasPassword) {
		if (!req.password) {
			return {
				code: "PASSWORD_REQUIRED",
				message: "Enter your password to confirm it's you. Nothing was deleted.",
			};
		}
	} else if (!sessionIsFresh(facts.sessionAgeMs)) {
		return {
			code: "REAUTH_REQUIRED",
			message:
				"Your account has no password, so sign in again, then delete it within 5 minutes. Nothing was deleted.",
		};
	}
	if (facts.twoFactorEnabled && !req.code?.trim()) {
		return {
			code: "TWO_FACTOR_CODE_REQUIRED",
			message: "Enter the code from your authenticator app, or a backup code. Nothing was deleted.",
		};
	}
	return null;
}
