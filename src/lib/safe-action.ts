import { createSafeActionClient } from "next-safe-action";
import { env } from "@/env";
import { getSession } from "@/lib/auth/session";
import { needsTwoFactorSetup, TWO_FACTOR_REQUIRED_MESSAGE } from "@/lib/auth/two-factor-policy";

export const actionClient = createSafeActionClient();

/**
 * Action client that requires an authenticated user. The session's user is
 * available as `ctx.user` inside the action. Throws (surfaced as the action's
 * error) rather than redirecting, so callers can show an inline message. Refuses a
 * user who still has to set up two-factor sign-in (ADR-0030).
 */
export const authActionClient = actionClient.use(async ({ next }) => {
	const session = await getSession();
	if (!session?.user) throw new Error("You must be signed in to do that.");
	if (needsTwoFactorSetup(session.user, env.REQUIRE_TWO_FACTOR)) {
		throw new Error(TWO_FACTOR_REQUIRED_MESSAGE);
	}
	return next({ ctx: { user: session.user } });
});
