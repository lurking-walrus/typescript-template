import { signInMethodsClient } from "@kornorg/auth/client";

/** The page with the "Sign-in methods" section. */
export const SIGN_IN_METHODS_PAGE = "/settings/profile";

/**
 * Call after a password sign-in, and after the two-factor code. Someone who was refused by
 * Google because their account already has a password is sent on to Google to connect the two,
 * and lands on `next`. `true` means the browser is leaving, so don't navigate.
 */
export function finishConnecting(next: string): Promise<boolean> {
	return signInMethodsClient().finishConnecting({
		callbackURL: next,
		errorCallbackURL: SIGN_IN_METHODS_PAGE,
	});
}
