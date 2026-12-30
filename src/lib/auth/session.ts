import { createAuthHelpers } from "@kornorg/auth/next";
import { auth } from "@/lib/auth";

/**
 * This app's session helpers, from `@kornorg/auth`. `requireUser({ next })` is the real
 * enforcement point for pages and actions (the proxy's cookie check is only an optimistic
 * redirect); `requireRole()` adds a role; `withApiSession()` gates JSON routes.
 */
export const { getSession, requireUser, requireRole, withApiSession, twoFactorSetupHref } =
	createAuthHelpers({ auth });
