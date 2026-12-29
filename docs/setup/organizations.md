# Organizations (more than one person per account)

The template ships the role list and permission map (`src/lib/auth/permissions.ts`,
[ADR-0035](../adr/0035-organization-roles.md)) with organizations **off**: an account is one
person, and `can()` lets a signed-in user do everything to their own. Turn them on only when an
app needs several people to share data.

The code below was run against the template when this guide was written. It is not compiled by
CI, so read the type errors and failing tests after you paste it.

## 1. The flag

Set `ORGANIZATIONS_ENABLED` to `true` in `src/lib/auth/permissions.ts`, edit `PERMISSIONS` for
your app, and update the "is off in the template" test beside it.

## 2. better-auth's plugin

`src/lib/auth/organizations.ts`:

```ts
import type { BetterAuthPlugin } from "better-auth";
import { APIError, createAuthMiddleware, getSessionFromCtx } from "better-auth/api";
import { organization } from "better-auth/plugins/organization";
import { needsTwoFactorSetup, TWO_FACTOR_REQUIRED_MESSAGE } from "./two-factor-policy";

export function organizationPlugins(options: { requireTwoFactor: boolean }) {
	const twoFactorGate = {
		id: "organization-two-factor",
		hooks: {
			before: [
				{
					matcher: (ctx) => Boolean(ctx.path?.startsWith("/organization/")),
					handler: createAuthMiddleware(async (ctx) => {
						const session = await getSessionFromCtx(ctx);
						if (session && needsTwoFactorSetup(session.user, options.requireTwoFactor)) {
							throw new APIError("FORBIDDEN", { message: TWO_FACTOR_REQUIRED_MESSAGE });
						}
					}),
				},
			],
		},
	} satisfies BetterAuthPlugin;
	return [twoFactorGate, organization({ requireEmailVerificationOnInvitation: true })];
}
```

The gate matters: the plugin knows nothing about two-factor, so without it an account that
still has to add an authenticator could manage an organization.

In `src/lib/auth.ts`, add `...organizationPlugins({ requireTwoFactor: env.REQUIRE_TWO_FACTOR })`
to `plugins` (before `nextCookies()`), and `organization`, `member` and `invitation` from
`schema` to the `drizzleAdapter` schema. Give `organization()` a `sendInvitationEmail` that
calls `sendEmail()`. An organization invitation doesn't create an account: while sign-up is
closed, a new person also needs a sign-up invitation (`pnpm invite:create`).

## 3. Tables

Add to `src/db/schema.ts`, and add
`activeOrganizationId: text("active_organization_id")` to the `session` table (the plugin
requires the column):

```ts
export const organization = pgTable("organization", {
	id: text("id").primaryKey(),
	name: text("name").notNull(),
	slug: text("slug").notNull().unique(),
	logo: text("logo"),
	metadata: text("metadata"),
	createdAt: timestamp("created_at").notNull(),
});

export const member = pgTable(
	"member",
	{
		id: text("id").primaryKey(),
		organizationId: text("organization_id")
			.notNull()
			.references(() => organization.id, { onDelete: "cascade" }),
		userId: text("user_id")
			.notNull()
			.references(() => user.id, { onDelete: "cascade" }),
		role: text("role").notNull(),
		createdAt: timestamp("created_at").notNull(),
	},
	(table) => [
		index("member_organization_id_idx").on(table.organizationId),
		index("member_user_id_idx").on(table.userId),
	],
);

export const invitation = pgTable(
	"invitation",
	{
		id: text("id").primaryKey(),
		organizationId: text("organization_id")
			.notNull()
			.references(() => organization.id, { onDelete: "cascade" }),
		email: text("email").notNull(),
		role: text("role"),
		status: text("status").notNull(),
		expiresAt: timestamp("expires_at").notNull(),
		createdAt: timestamp("created_at").notNull(),
		inviterId: text("inviter_id")
			.notNull()
			.references(() => user.id, { onDelete: "cascade" }),
	},
	(table) => [
		index("invitation_organization_id_idx").on(table.organizationId),
		index("invitation_email_idx").on(table.email),
	],
);
```

Then `pnpm db:generate --name organizations` and commit the migration.

## 4. Account deletion

An organization has no user key, so deleting an account would leave it behind, or leave a
shared one with no owner. In `src/lib/auth/account-purge.ts`, widen `Database` to
`Pick<typeof appDb, "delete" | "select">`, import `inArray` and `AccountDeletionBlockedError`
(from `./account-deletion`), and add:

```ts
/**
 * The organizations only this account belongs to. Refuses while the account is the only owner
 * of one that others belong to: deleting it would leave them without an owner. Call it before
 * anything is deleted, billing included.
 */
export async function soloOrganizations(database: Database, userId: string): Promise<string[]> {
	const rows = await database
		.select({
			organizationId: schema.member.organizationId,
			userId: schema.member.userId,
			role: schema.member.role,
		})
		.from(schema.member)
		.where(
			inArray(
				schema.member.organizationId,
				database
					.select({ id: schema.member.organizationId })
					.from(schema.member)
					.where(eq(schema.member.userId, userId)),
			),
		);
	const isOwner = (role: string) => role.split(",").includes("owner");
	const solo: string[] = [];
	for (const id of new Set(rows.map((row) => row.organizationId))) {
		const members = rows.filter((row) => row.organizationId === id);
		const others = members.filter((row) => row.userId !== userId);
		if (others.length === 0) solo.push(id);
		else if (
			!others.some((row) => isOwner(row.role)) &&
			members.some((row) => row.userId === userId && isOwner(row.role))
		) {
			throw new AccountDeletionBlockedError(
				"You're the only owner of an organization that has other members. Make one of them an owner first.",
			);
		}
	}
	return solo;
}
```

Add to `EXPLICITLY_PURGED`:

```ts
	organization:
		"Shared by its members, so no user key. One whose only member is the account goes; a sole owner of a shared one must hand it over first.",
```

In `purgeAccountRows`, before the user row goes:

```ts
	const solo = await soloOrganizations(database, account.id);
	if (solo.length > 0) {
		await database.delete(schema.organization).where(inArray(schema.organization.id, solo));
	}
	await database.delete(schema.invitation).where(eq(schema.invitation.email, email));
```

In `src/lib/auth.ts`, make `await soloOrganizations(db, account.id);` the **first** line of
`deleteAccountData`, so a refusal comes before billing is cancelled.

## 5. A scope for organization operations

`src/operations/organization-scope.ts`:

```ts
import { type AuthorizeRequest, defineScope, OperationError } from "@kornorg/operations";
import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { member } from "@/db/schema";
import { env } from "@/env";
import { can, type Permission } from "@/lib/auth/permissions";
import { ROLE_REQUIRED_MESSAGE } from "@/lib/auth/roles";
import { needsTwoFactorSetup, TWO_FACTOR_REQUIRED_MESSAGE } from "@/lib/auth/two-factor-policy";
import type { AppContext } from "./scope";

export type OrganizationContext = AppContext & { organizationId: string };

export const defineOrganizationOperation = defineScope({
	name: "organization",
	roles: ["data:read", "data:write", "members:manage", "billing:manage", "organization:delete"],
	async authorize(
		context: AppContext,
		{ role: permission, input }: AuthorizeRequest<Permission, { organizationId: string }>,
	): Promise<OrganizationContext> {
		if (needsTwoFactorSetup(context.user, env.REQUIRE_TWO_FACTOR)) {
			throw new OperationError("two_factor_required", TWO_FACTOR_REQUIRED_MESSAGE);
		}
		const [membership] = await db
			.select({ userId: member.userId, role: member.role })
			.from(member)
			.where(
				and(eq(member.userId, context.user.id), eq(member.organizationId, input.organizationId)),
			)
			.limit(1);
		// Someone else's organization reads like one that doesn't exist.
		if (!membership) throw new OperationError("not_found", "Organization not found.");
		if (!can(context.user, permission, { membership })) {
			throw new OperationError("forbidden", ROLE_REQUIRED_MESSAGE);
		}
		return { ...context, organizationId: input.organizationId };
	},
});
```

An operation then names the permission as its role and takes the organization in its input:
`defineOrganizationOperation({ role: "billing:manage", input: z.object({ organizationId: z.string() }), … })`.
The membership is read from the database on every call; never trust the client's
`activeOrganizationId` without that lookup.

## 6. The data

- A table of shared rows gets `organizationId` (with `onDelete: "cascade"`), and every query
  filters on it, the way `ownedBy()` filters on `userId`.
- Billing still belongs to a user (`@kornorg/billing`). Gating it with `billing:manage` does
  not make a subscription shared.

## 7. Tests

- In `tenant-isolation.specs.ts`, seed an organization for each account (`SEEDERS`) and give
  each new operation a check that calls it with the victim's `organizationId`.
- Test each operation as an owner, an admin, a member and an outsider.
- Test that deleting a sole owner of a shared organization is refused.
