/**
 * Organization roles and what each may do (ADR-0035). For an app that needs more than one
 * person per account; off until then.
 *
 * Pure, like ./roles.ts, so pages, operations and API routes decide the same way. These are a
 * person's roles inside one organization. The app-wide `user`/`admin` role (./roles.ts) is
 * separate and grants nothing here.
 */

/**
 * Turn on only together with the steps in docs/setup/organizations.md. On its own it grants
 * nobody anything: with no membership table there is no membership to pass.
 */
export const ORGANIZATIONS_ENABLED: boolean = false;

/** The closed list of roles, named as better-auth's organization plugin names them. */
export const ORG_ROLES = ["owner", "admin", "member"] as const;
export type OrgRole = (typeof ORG_ROLES)[number];

/** What an app protects, and the roles that may do it. Edit this list per app. */
export const PERMISSIONS = {
	"data:read": ["owner", "admin", "member"],
	"data:write": ["owner", "admin", "member"],
	"members:manage": ["owner", "admin"],
	"billing:manage": ["owner"],
	"organization:delete": ["owner"],
} as const satisfies Record<string, readonly OrgRole[]>;
export type Permission = keyof typeof PERMISSIONS;

/** A person's row in the organization being acted on. `role` may list several, comma separated. */
export type Membership = { userId: string; role: string };

/**
 * May `user` do `permission`?
 *
 * With organizations off, an account is one person, who owns it: a signed-in user may do
 * everything to their own account. Which rows are theirs is still `ownedBy()` (./ownership.ts).
 *
 * With organizations on, the answer comes from `membership`, which the caller reads from the
 * database for this user and the organization being acted on (never from the client). No
 * membership, another person's membership or an unknown role grants nothing.
 *
 *   can(user, "billing:manage", { membership })
 */
export function can(
	user: { id: string } | null | undefined,
	permission: Permission,
	options: { membership?: Membership | null; organizations?: boolean } = {},
): boolean {
	const { membership, organizations = ORGANIZATIONS_ENABLED } = options;
	if (!user || !Object.hasOwn(PERMISSIONS, permission)) return false;
	if (!organizations) return true;
	if (!membership || membership.userId !== user.id) return false;
	const allowed: readonly string[] = PERMISSIONS[permission];
	// better-auth stores several roles as "admin,member".
	return membership.role.split(",").some((role) => allowed.includes(role));
}
