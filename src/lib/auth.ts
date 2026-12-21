import { MAX_PASSWORD_LENGTH, MIN_PASSWORD_LENGTH, passwordError } from "@app/shared/password";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { APIError, createAuthMiddleware } from "better-auth/api";
import { nextCookies } from "better-auth/next-js";
import { LEGAL_VERSION } from "@/content/legal/config";
import { db } from "@/db";
import * as schema from "@/db/schema";
import { env } from "@/env";
import { AccountDeletionBlockedError, accountDeletion } from "@/lib/auth/account-deletion";
import { purgeAccountRows } from "@/lib/auth/account-purge";
import { hardenedAuthOptions, PASSWORD_RESET_POLICY } from "@/lib/auth/hardening";
import { mobilePlugins, mobileTrustedOrigins } from "@/lib/auth/mobile";
import { USER_ADDITIONAL_FIELDS } from "@/lib/auth/user-fields";
import { sendEmail } from "@/lib/email";
import { isBillingEnabled } from "@/lib/stripe/client";
import { deleteStripeCustomerFor } from "@/lib/stripe/customer";

/**
 * Lifetime of reset-password and email-verification links. Pinned explicitly (a
 * single source of truth) so the value in the email copy can't drift from the
 * value better-auth enforces.
 */
const LINK_EXPIRY_SECONDS = 60 * 60;
const LINK_EXPIRY_LABEL = "1 hour";

const hardening = hardenedAuthOptions({
	database: db,
	legalVersion: LEGAL_VERSION,
	signupEnabled: env.NEXT_PUBLIC_SIGNUP_ENABLED,
	appUrl: env.NEXT_PUBLIC_APP_URL,
	requireTwoFactor: env.REQUIRE_TWO_FACTOR,
	social: {
		google: { clientId: env.GOOGLE_CLIENT_ID, clientSecret: env.GOOGLE_CLIENT_SECRET },
		apple: { clientId: env.APPLE_CLIENT_ID, clientSecret: env.APPLE_CLIENT_SECRET },
	},
});

export const auth = betterAuth({
	database: drizzleAdapter(db, {
		provider: "pg",
		schema: {
			user: schema.user,
			session: schema.session,
			account: schema.account,
			verification: schema.verification,
			rateLimit: schema.rateLimit,
			twoFactor: schema.twoFactor,
		},
	}),
	secret: env.BETTER_AUTH_SECRET,
	baseURL: env.NEXT_PUBLIC_APP_URL,
	// The base URL's own origin is always trusted; this only adds the mobile app.
	trustedOrigins: mobileTrustedOrigins,
	user: {
		additionalFields: USER_ADDITIONAL_FIELDS,
	},
	emailAndPassword: {
		enabled: true,
		minPasswordLength: MIN_PASSWORD_LENGTH,
		maxPasswordLength: MAX_PASSWORD_LENGTH,
		// Only block sign-in on unverified email in production, so local dev and
		// e2e stay frictionless. The verification email is still sent below.
		requireEmailVerification: env.NODE_ENV === "production",
		resetPasswordTokenExpiresIn: LINK_EXPIRY_SECONDS,
		// A reset ends every session of the account (src/lib/auth/hardening.ts).
		...PASSWORD_RESET_POLICY,
		sendResetPassword: async ({ user, url }) => {
			await sendEmail({
				to: user.email,
				subject: "Reset your password",
				text: `Reset your password by opening this link:\n\n${url}\n\nThis link expires in ${LINK_EXPIRY_LABEL}. If you didn't request this, you can ignore this email.`,
			});
		},
	},
	emailVerification: {
		sendOnSignUp: true,
		// Re-send a fresh link whenever an unverified user tries to sign in, so a
		// lost/expired first email self-heals: they just attempt sign-in again. In
		// production this pairs with `requireEmailVerification` — the sign-in is
		// rejected with EMAIL_NOT_VERIFIED and a new link goes out. Users can also
		// request one explicitly at /verify-email.
		sendOnSignIn: true,
		autoSignInAfterVerification: true,
		expiresIn: LINK_EXPIRY_SECONDS,
		sendVerificationEmail: async ({ user, url }) => {
			await sendEmail({
				to: user.email,
				subject: "Verify your email",
				text: `Confirm your email address by opening this link:\n\n${url}\n\nThis link expires in ${LINK_EXPIRY_LABEL}.`,
			});
		},
	},
	// Sign-up switch, invitations, social sign-up consent, account linking and database
	// rate limits: src/lib/auth/hardening.ts (typescript-template#161).
	socialProviders: hardening.socialProviders,
	account: hardening.account,
	databaseHooks: hardening.databaseHooks,
	rateLimit: hardening.rateLimit,
	hooks: {
		// Server-side password policy (defense in depth — the client form can be
		// bypassed). Enforces the full policy in shared/src/password.ts, not just the
		// min length better-auth checks natively.
		before: createAuthMiddleware(async (ctx) => {
			if (ctx.path === "/sign-up/email" || ctx.path === "/reset-password") {
				const pw = (ctx.body as { password?: string } | undefined)?.password;
				if (typeof pw === "string") {
					const err = passwordError(pw);
					if (err) throw new APIError("BAD_REQUEST", { message: err });
				}
			}
			// The Terms consent and the sign-up switch are checked by the gates in
			// hardening.ts, for the email form and for Google or Apple sign-ups alike.
		}),
	},
	// nextCookies() ensures Set-Cookie headers from server actions are persisted
	// (App Router). It must stay the last plugin.
	plugins: [
		...hardening.plugins,
		// Settings → Security → Delete account (ADR-0031): billing first, then every row.
		accountDeletion({
			deleteAccountData: async (account) => {
				if (isBillingEnabled) {
					try {
						await deleteStripeCustomerFor(account.id);
					} catch {
						throw new AccountDeletionBlockedError(
							"Your subscription couldn't be cancelled, so the account wasn't deleted. Try again in a minute, or contact support.",
						);
					}
				}
				await purgeAccountRows(db, account);
			},
		}),
		...mobilePlugins,
		nextCookies(),
	],
});

export type Session = typeof auth.$Infer.Session;

/**
 * REQUIRE_TWO_FACTOR (ADR-0030), exported here so session helpers read it from the auth
 * module their tests already mock, instead of importing the validated env themselves.
 */
export const twoFactorRequired: boolean = env.REQUIRE_TWO_FACTOR;
