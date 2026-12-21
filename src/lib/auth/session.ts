import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { env } from "@/env";
import { auth } from "@/lib/auth";
import { TWO_FACTOR_SETUP_PAGE } from "./two-factor-page";
import { needsTwoFactorSetup } from "./two-factor-policy";

/** Read the current session (or null) inside a Server Component / server action. */
export async function getSession() {
	return auth.api.getSession({ headers: await headers() });
}

/** Where a signed-in user without an authenticator goes first, coming back to `next`. */
export function twoFactorSetupHref(next: string): string {
	return `${TWO_FACTOR_SETUP_PAGE}?next=${encodeURIComponent(next)}`;
}

/**
 * Require an authenticated user; redirect to sign-in otherwise. This is the real
 * enforcement point — the middleware redirect is only an optimistic cookie check.
 * Call this in every protected page/action so auth can't be forgotten.
 *
 * With REQUIRE_TWO_FACTOR on (the default, ADR-0030), a user without an authenticator
 * is sent to set one up first and then comes back to `next` (pass the page's own path).
 */
export async function requireUser(options: { next?: string } = {}) {
	const session = await getSession();
	const next = options.next ?? "/dashboard";
	if (!session?.user) redirect(`/sign-in?next=${encodeURIComponent(next)}`);
	if (needsTwoFactorSetup(session.user, env.REQUIRE_TWO_FACTOR)) {
		redirect(twoFactorSetupHref(next));
	}
	return session.user;
}
