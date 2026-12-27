import { OperationError } from "@kornorg/operations";
import { createSafeActionClient, DEFAULT_SERVER_ERROR_MESSAGE } from "next-safe-action";
import { env } from "@/env";
import { hasRole, ROLE_REQUIRED_MESSAGE } from "@/lib/auth/roles";
import { getSession } from "@/lib/auth/session";
import { needsTwoFactorSetup, TWO_FACTOR_REQUIRED_MESSAGE } from "@/lib/auth/two-factor-policy";

/**
 * An OperationError is written for the person, so its message reaches the form. Any other
 * error is a bug: it is logged, and the person sees only that something went wrong.
 */
export const actionClient = createSafeActionClient({
	handleServerError(error) {
		if (error instanceof OperationError) return error.message;
		console.error("Action error:", error.message);
		return DEFAULT_SERVER_ERROR_MESSAGE;
	},
});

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

/**
 * Action client for admins only (ADR-0031): `authActionClient` plus a role check. The role
 * is read from the session, which reads the `user.role` column on every request.
 */
export const adminActionClient = authActionClient.use(async ({ next, ctx }) => {
	if (!hasRole(ctx.user, "admin")) throw new Error(ROLE_REQUIRED_MESSAGE);
	return next({ ctx });
});
