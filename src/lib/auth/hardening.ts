/**
 * The sign-in hardening every app gets from this template (typescript-template#161), as one
 * factory so src/lib/auth.ts and the integration tests (hardening.test.ts) build the same
 * thing:
 *
 *  - sign-up is closed unless NEXT_PUBLIC_SIGNUP_ENABLED is on, apart from a new install's
 *    first account; invitations (`pnpm invite:create`) let one person in at a time;
 *  - a Google or Apple sign-in never creates an account by itself (`disableImplicitSignUp`):
 *    only the sign-up page can, after its Terms checkbox, and the same switch and invitation
 *    rules apply as for the email form;
 *  - a social account links to an existing one only when both sides have a verified email;
 *  - rate limits are counted in the database, so they hold across Lambda instances;
 *  - a password reset signs out every other session;
 *  - two-factor sign-in (TOTP + backup codes), also after Google or Apple, required by
 *    default (REQUIRE_TWO_FACTOR, ADR-0030; two-factor.ts, two-factor-policy.ts).
 */
import type { BetterAuthOptions, BetterAuthPlugin } from "better-auth";
import { getOAuthState } from "better-auth/api";
import type { db as appDb } from "@/db";
import { AUTH_RATE_RULES } from "./rate-rules";
import { publicSignupOpen } from "./signup";
import { admitSignup, emailSignUpGate, redeemInviteOnCreate } from "./signup-invite";
import { createDatabaseInviteStore } from "./signup-invite-store";
import { socialSignUpGate, stampSocialSignUpConsent } from "./social-sign-up-gate";
import { authenticatorLabel, twoFactorPlugins } from "./two-factor";

type Database = typeof appDb;

export type SocialCredentials = {
	google?: { clientId?: string; clientSecret?: string };
	apple?: { clientId?: string; clientSecret?: string };
};

/** A provider is registered only with both its id and secret, and never signs up by itself. */
export function socialProvidersFrom(credentials: SocialCredentials) {
	const { google, apple } = credentials;
	return {
		...(google?.clientId && google.clientSecret
			? {
					google: {
						clientId: google.clientId,
						clientSecret: google.clientSecret,
						disableImplicitSignUp: true,
						// The person may be signed in to several Google accounts; let them choose.
						prompt: "select_account" as const,
					},
				}
			: {}),
		...(apple?.clientId && apple.clientSecret
			? {
					apple: {
						clientId: apple.clientId,
						clientSecret: apple.clientSecret,
						disableImplicitSignUp: true,
					},
				}
			: {}),
	};
}

/**
 * Spread into `emailAndPassword`. A reset means the old password may be known to someone
 * else, so every session of that account ends (typescript-template#161, finding 5).
 */
export const PASSWORD_RESET_POLICY = { revokeSessionsOnPasswordReset: true } as const;

export function hardenedAuthOptions(options: {
	database: Database | (() => Database);
	legalVersion: string;
	signupEnabled: boolean;
	social: SocialCredentials;
	/** The app's own URL; its host is the label an authenticator app shows. */
	appUrl: string | undefined;
	requireTwoFactor: boolean;
}) {
	const isPublicSignupOpen = publicSignupOpen({
		enabled: options.signupEnabled,
		database: options.database,
	});
	const store = createDatabaseInviteStore(options.database);
	const admit = admitSignup({ isPublicSignupOpen, store });
	const redeem = redeemInviteOnCreate({
		isPublicSignupOpen,
		store,
		stamp: stampSocialSignUpConsent(options.legalVersion),
		oauthServerContext: async () => (await getOAuthState())?.serverContext,
	});

	return {
		socialProviders: socialProvidersFrom(options.social),
		account: {
			accountLinking: {
				enabled: true,
				// Not "trusted": link only when the provider says the email is verified, and
				// the existing account has verified its own (blocks account pre-hijacking).
				trustedProviders: [] as string[],
				requireLocalEmailVerified: true,
				allowDifferentEmails: false,
			},
		},
		databaseHooks: {
			user: {
				create: {
					// A provider-created account carries the consent the sign-up page collected,
					// or is refused; while sign-up is closed its invitation is spent here.
					before: async (data: Record<string, unknown>, ctx: unknown) =>
						redeem(data, ctx as { path?: string; body?: unknown } | null),
				},
			},
		},
		rateLimit: {
			enabled: true,
			window: 60,
			max: 100,
			storage: "database" as const,
			customRules: AUTH_RATE_RULES,
		},
		plugins: [
			emailSignUpGate({ legalVersion: options.legalVersion, admit }),
			socialSignUpGate({ legalVersion: options.legalVersion, isSignupAllowed: admit }),
			...twoFactorPlugins({
				issuer: authenticatorLabel(options.appUrl),
				required: options.requireTwoFactor,
			}),
		] satisfies BetterAuthPlugin[],
	} satisfies Partial<BetterAuthOptions>;
}
