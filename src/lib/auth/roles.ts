/**
 * App-level roles (ADR-0031). Coarse on purpose: "user" for everyone, "admin" for the people
 * who run the app. Per-record access is ownership (./ownership.ts), not a role; teams and
 * organizations are left to each app.
 *
 * Pure, so pages, server actions and API routes decide the same way. The role comes from the
 * `user.role` column, which nobody can set from the app (`input: false` in ./user-fields.ts);
 * it changes only through `pnpm user:role <email> <role>`.
 */
export const ROLES = ["user", "admin"] as const;
export type Role = (typeof ROLES)[number];

export function isRole(value: unknown): value is Role {
	return typeof value === "string" && (ROLES as readonly string[]).includes(value);
}

/** The user's role, or "user" for anything missing or unknown (an unknown value grants nothing). */
export function roleOf(user: object | null | undefined): Role {
	const role = (user as { role?: unknown } | null | undefined)?.role;
	return isRole(role) ? role : "user";
}

/** Whether the user holds `role`. "admin" is not a superset of other roles: ask for what you need. */
export function hasRole(user: object | null | undefined, role: Role): boolean {
	return Boolean(user) && roleOf(user) === role;
}

export const ROLE_REQUIRED_MESSAGE = "You don't have access to that.";
