import {
	type AuthorizeRequest,
	defineScope,
	type OperationContext,
	OperationError,
} from "@kornorg/operations";
import { env } from "@/env";
import { NotOwnedError } from "@/lib/auth/ownership";
import { hasRole, ROLE_REQUIRED_MESSAGE, ROLES, type Role } from "@/lib/auth/roles";
import { needsTwoFactorSetup, TWO_FACTOR_REQUIRED_MESSAGE } from "@/lib/auth/two-factor-policy";

/** What this app's operations get: who is acting, and that person's account. */
export type AppContext = OperationContext & {
	user: { id: string; name: string; email: string; role: string; twoFactorEnabled: boolean };
};

/**
 * Operations on the signed-in person's own account. `role: "user"` is any signed-in account;
 * `role: "admin"` is only the people who run the app (ADR-0031).
 *
 * Two-factor (ADR-0030) and roles are decided here for every interface. Which rows an account
 * may touch is decided in the query, with `ownedBy()` and `assertOwnedRefs()`.
 *
 * An app with teams or workspaces adds a second `defineScope` whose `authorize` takes the
 * workspace from the input, looks up the membership and returns it in the context.
 */
export const defineOperation = defineScope({
	name: "account",
	roles: ROLES,
	authorize(context: AppContext, { role }: AuthorizeRequest<Role, unknown>): AppContext {
		if (needsTwoFactorSetup(context.user, env.REQUIRE_TWO_FACTOR)) {
			throw new OperationError("two_factor_required", TWO_FACTOR_REQUIRED_MESSAGE);
		}
		if (role !== "user" && !hasRole(context.user, role)) {
			throw new OperationError("forbidden", ROLE_REQUIRED_MESSAGE);
		}
		return context;
	},
	mapError: (error) =>
		error instanceof NotOwnedError
			? new OperationError("not_found", `${error.message}.`, { cause: error })
			: undefined,
});
