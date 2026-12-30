import { AccountDeletionBlockedError, type CreateAuthOptions } from "@kornorg/auth";
import { eq } from "drizzle-orm";
import { LEGAL_VERSION } from "@/content/legal/config";
import { db } from "@/db";
import { supportRequest } from "@/db/schema";
import { env } from "@/env";
import { mobileFor } from "@/lib/auth/mobile";
import { sendEmail } from "@/lib/email";
import { isBillingEnabled } from "@/lib/stripe/client";
import { deleteStripeCustomerFor } from "@/lib/stripe/customer";

/**
 * This app's part of deleting an account (ADR-0031), run before the auth rows go: billing
 * first, then the rows that name the person without a foreign key. A new table like that needs
 * a delete here and an entry in src/__tests__/account-purge.test.ts.
 */
export async function deleteAccountData(account: { id: string; email: string }): Promise<void> {
	if (isBillingEnabled) {
		try {
			await deleteStripeCustomerFor(account.id);
		} catch {
			throw new AccountDeletionBlockedError(
				"Your subscription couldn't be cancelled, so the account wasn't deleted. Try again in a minute, or contact support.",
			);
		}
	}
	// Support messages may come from signed-out visitors, so they carry an email, not a user id.
	await db.delete(supportRequest).where(eq(supportRequest.email, account.email.toLowerCase()));
}

/**
 * What this app passes to `createAuth()` from `@kornorg/auth` (ADR-0036). Apart from
 * src/lib/auth.ts so the auth tests build a server from the same options.
 */
export function authOptions() {
	return {
		db,
		secret: env.BETTER_AUTH_SECRET,
		baseURL: env.NEXT_PUBLIC_APP_URL,
		legalVersion: LEGAL_VERSION,
		signupEnabled: env.NEXT_PUBLIC_SIGNUP_ENABLED,
		requireTwoFactor: env.REQUIRE_TWO_FACTOR,
		// Only block sign-in on an unverified email in production, so local dev and e2e stay
		// frictionless. The verification email is still sent.
		requireEmailVerification: env.NODE_ENV === "production",
		social: {
			google: { clientId: env.GOOGLE_CLIENT_ID, clientSecret: env.GOOGLE_CLIENT_SECRET },
			apple: { clientId: env.APPLE_CLIENT_ID, clientSecret: env.APPLE_CLIENT_SECRET },
		},
		sendEmail: async ({ to, subject, text }) => {
			await sendEmail({ to, subject, text });
		},
		deleteAccountData,
		mobile: mobileFor(env.NODE_ENV),
	} satisfies CreateAuthOptions;
}
