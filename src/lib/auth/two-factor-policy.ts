/**
 * Whether a signed-in user may use the app yet (typescript-template#161, ADR-0030). With
 * REQUIRE_TWO_FACTOR on (the default), an account without an authenticator is sent to set
 * one up before anything else: pages redirect, JSON routes and server actions refuse, and
 * the CLI can't be signed in. Pure, so every caller decides the same way.
 */
export { TWO_FACTOR_REQUIRED_ERROR } from "@app/shared/api";
export const TWO_FACTOR_REQUIRED_MESSAGE =
	"Set up two-factor sign-in first. Open the app in your browser to add an authenticator.";

/**
 * Whether the account has a verified authenticator. Reads `twoFactorEnabled`, which the
 * twoFactor plugin adds to the user; auth.ts combines its plugins in an array, so the
 * session type doesn't carry the field and it is read here by name.
 */
export function twoFactorIsOn(user: object | null | undefined): boolean {
	return (user as { twoFactorEnabled?: unknown } | null | undefined)?.twoFactorEnabled === true;
}

export function needsTwoFactorSetup(user: object | null | undefined, required: boolean): boolean {
	return required && Boolean(user) && !twoFactorIsOn(user);
}
