/**
 * Consent and the sign-up switch for Google and Apple sign-ups (typescript-template#161,
 * ported from career-manager's ADR-0076 and ADR-0101).
 *
 * A first social sign-in never touches `/sign-up/email`, so without this it created accounts
 * that accepted no Terms and ignored whether sign-up is open. Providers are registered with
 * `disableImplicitSignUp`, so an account is created only when the request says
 * `requestSignUp: true`, which only the sign-up page sends, after its Terms checkbox. This
 * gate checks that request the same two ways as the email form and carries the accepted
 * version through the round trip in server-trusted OAuth state, never in `additionalData`
 * (client-controlled). The user-create hook then stamps it, or refuses the account.
 */
import type { BetterAuthPlugin } from "better-auth";
import {
	APIError,
	addOAuthServerContext,
	createAuthMiddleware,
	getOAuthState,
} from "better-auth/api";
import { CONSENT_MESSAGE, closedSignupMessage, inviteHashOf } from "./signup-invite";

/** The consent to stamp from the OAuth state, or null, which refuses the account. */
export function socialSignUpConsent(
	serverContext: unknown,
	currentLegalVersion: string,
): { legalAcceptedVersion: string; legalAcceptedAt: Date } | null {
	if (!serverContext || typeof serverContext !== "object") return null;
	const { legalAcceptedVersion, legalAcceptedAt } = serverContext as Record<string, unknown>;
	if (legalAcceptedVersion !== currentLegalVersion) return null;
	const at = typeof legalAcceptedAt === "string" ? new Date(legalAcceptedAt) : null;
	if (!at || Number.isNaN(at.getTime())) return null;
	return { legalAcceptedVersion: currentLegalVersion, legalAcceptedAt: at };
}

export function socialSignUpGate(options: {
	legalVersion: string;
	/** Open to the public, or the request carries a redeemable invitation. */
	isSignupAllowed: (invite?: unknown) => Promise<boolean>;
}): BetterAuthPlugin {
	return {
		id: "social-sign-up-gate",
		hooks: {
			before: [
				{
					matcher: (ctx) => ctx.path === "/sign-in/social",
					handler: createAuthMiddleware(async (ctx) => {
						const body = ctx.body as
							| {
									requestSignUp?: boolean;
									additionalData?: { legalAcceptedVersion?: unknown; inviteCode?: unknown };
							  }
							| undefined;
						if (!body?.requestSignUp) return;
						const invite = body.additionalData?.inviteCode;
						if (!(await options.isSignupAllowed(invite))) {
							throw new APIError("FORBIDDEN", { message: closedSignupMessage(invite) });
						}
						if (body.additionalData?.legalAcceptedVersion !== options.legalVersion) {
							throw new APIError("BAD_REQUEST", { message: CONSENT_MESSAGE });
						}
						const inviteHash = inviteHashOf(invite);
						await addOAuthServerContext({
							legalAcceptedVersion: options.legalVersion,
							legalAcceptedAt: new Date().toISOString(),
							// Only the hash rides the OAuth state; the user-create hook spends it.
							...(inviteHash ? { inviteHash } : {}),
						});
					}),
				},
			],
		},
	};
}

/**
 * Part of `databaseHooks.user.create.before`: the data to write, with consent stamped, for a
 * provider-created user; throws when that user carries no consent; leaves every other
 * creation path alone.
 */
export function stampSocialSignUpConsent(legalVersion: string) {
	return async <T extends Record<string, unknown>>(
		data: T,
		ctx: { path?: string; body?: unknown } | null | undefined,
	): Promise<{ data: T & { legalAcceptedVersion: string; legalAcceptedAt: Date } } | undefined> => {
		const path = ctx?.path;
		let consent: ReturnType<typeof socialSignUpConsent>;
		if (path?.startsWith("/callback/")) {
			consent = socialSignUpConsent((await getOAuthState())?.serverContext, legalVersion);
		} else if (path === "/sign-in/social") {
			const body = ctx?.body as { additionalData?: { legalAcceptedVersion?: unknown } } | undefined;
			consent = socialSignUpConsent(
				{
					legalAcceptedVersion: body?.additionalData?.legalAcceptedVersion,
					legalAcceptedAt: new Date().toISOString(),
				},
				legalVersion,
			);
		} else {
			return undefined;
		}
		if (!consent) throw new APIError("FORBIDDEN", { message: CONSENT_MESSAGE });
		return { data: { ...data, ...consent } };
	};
}
