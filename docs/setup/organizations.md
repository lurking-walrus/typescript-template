# Organizations (more than one person per account)

The template ships the role list and permission map (`src/lib/auth/permissions.ts`,
[ADR-0035](../adr/0035-organization-roles.md)) with organizations **off**: an account is one
person, and `can()` lets a signed-in user do everything to their own. Turn them on only when an
app needs several people to share data.

This needs `@kornorg/auth` 0.3.0 or later, the first release whose `createAuth()` can host
better-auth's organization plugin. If the app pins an older one, raise it in `package.json` and
`shared/package.json` first, and read its changelog for what to do before upgrading.

The code in this guide was type-checked and tested in a copy of the template on 0.3.0. CI
doesn't compile it, so a later release of the template or a package can move under it.
After pasting it in, run `pnpm check:fix` to sort the new imports.

## 1. The flag

Set `ORGANIZATIONS_ENABLED` to `true` in `src/lib/auth/permissions.ts`, edit `PERMISSIONS` for
your app, and update the "is off in the template" test beside it.

## 2. better-auth's plugin

Create `src/lib/auth/organizations.ts`:

```ts
import { AccountDeletionBlockedError } from "@kornorg/auth";
import { needsTwoFactorSetup, TWO_FACTOR_REQUIRED_MESSAGE } from "@kornorg/auth/client";
import type { BetterAuthPlugin } from "better-auth";
import { APIError, createAuthMiddleware, getSessionFromCtx } from "better-auth/api";
import { organization } from "better-auth/plugins/organization";
import { eq, inArray } from "drizzle-orm";
import type { db as appDb } from "@/db";
import * as schema from "@/db/schema";
import { sendEmail } from "@/lib/email";

export function organizationPlugins(options: { requireTwoFactor: boolean; appUrl: string }) {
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
	const organizations = organization({
		requireEmailVerificationOnInvitation: true,
		sendInvitationEmail: async ({ id, email, organization: invitedTo, inviter }) => {
			const link = new URL(`/accept-invitation/${id}`, options.appUrl);
			await sendEmail({
				to: email,
				subject: `Join ${invitedTo.name}`,
				text: `${inviter.user.name} invited you to ${invitedTo.name}. Accept here:\n\n${link}`,
			});
		},
	});
	return [twoFactorGate, organizations];
}

type Database = Pick<typeof appDb, "select">;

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

The two-factor gate matters: the plugin knows nothing about two-factor, so without it an
account that still has to add an authenticator could manage an organization.

In `src/lib/auth-options.ts`, import what `authOptions()` now needs:

```ts
import { invitation, member, organization, session, supportRequest } from "@/db/schema";
import { organizationPlugins } from "@/lib/auth/organizations";
```

Add these two to the object `authOptions()` returns:

```ts
		plugins: organizationPlugins({
			requireTwoFactor: env.REQUIRE_TWO_FACTOR,
			appUrl: env.NEXT_PUBLIC_APP_URL,
		}),
		schema: { session, organization, member, invitation },
```

and change the object's `satisfies CreateAuthOptions;` to name the plugins, or their types don't
fit:

```ts
	} satisfies CreateAuthOptions<ReturnType<typeof organizationPlugins>>;
```

In `src/lib/auth-client.ts`, add the plugin's client half. Import `organizationClient` beside the
other client plugins and add it to the list:

```ts
import {
	inferAdditionalFields,
	organizationClient,
	twoFactorClient,
} from "better-auth/client/plugins";
```

```ts
		twoFactorClient(),
		organizationClient(),
```

The invitation email links to a page the app has to have. Create
`src/app/(app)/accept-invitation/[id]/page.tsx`:

```tsx
import type { Metadata } from "next";
import { requireUser } from "@/lib/auth/session";
import { AcceptInvitation } from "./accept-invitation";

export const metadata: Metadata = { title: "Accept invitation" };

export default async function AcceptInvitationPage({
	params,
}: {
	params: Promise<{ id: string }>;
}) {
	const { id } = await params;
	// Sends a signed-out visitor to sign in (or sign up) and back here.
	await requireUser({ next: `/accept-invitation/${encodeURIComponent(id)}` });
	return <AcceptInvitation invitationId={id} />;
}
```

and `accept-invitation.tsx` beside it:

```tsx
"use client";

import { Button } from "@kornorg/design-system";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { authClient } from "@/lib/auth-client";

export function AcceptInvitation({ invitationId }: { invitationId: string }) {
	const router = useRouter();
	const [error, setError] = useState<string>();
	const [pending, setPending] = useState(false);

	async function accept() {
		setPending(true);
		const result = await authClient.organization.acceptInvitation({ invitationId });
		if (result.error) {
			setError(result.error.message ?? "That invitation couldn't be accepted.");
			setPending(false);
			return;
		}
		router.push("/dashboard");
	}

	return (
		<div className="mx-auto flex w-full max-w-sm flex-col gap-4 px-6 py-16">
			<h1 className="text-xl font-semibold tracking-tight">You've been invited</h1>
			{error ? <p role="alert">{error}</p> : null}
			<Button onClick={accept} disabled={pending}>
				{pending ? "Joining…" : "Accept invitation"}
			</Button>
		</div>
	);
}
```

An organization invitation doesn't create an account. While sign-up is closed, a new person also
needs a sign-up invitation (`pnpm invite:create`). Only the invited, verified email can accept:
in local development, open the verification link printed to the server console first.

## 3. Tables

Add to `src/db/schema.ts`. `user`, `index`, `pgTable`, `text` and `timestamp` are already
imported there:

```ts
// The package's table plus the column better-auth's organization plugin needs. A local export
// takes the name over from the line above.
export const session = pgTable("session", {
	id: text("id").primaryKey(),
	expiresAt: timestamp("expires_at").notNull(),
	token: text("token").notNull().unique(),
	createdAt: timestamp("created_at").notNull(),
	updatedAt: timestamp("updated_at").notNull(),
	ipAddress: text("ip_address"),
	userAgent: text("user_agent"),
	userId: text("user_id")
		.notNull()
		.references(() => user.id, { onDelete: "cascade" }),
	activeOrganizationId: text("active_organization_id"),
});
```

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
shared one with no owner. `soloOrganizations()` (step 2) refuses the second case. Call it
before billing is cancelled, in `src/lib/auth-options.ts`. Add the imports:

```ts
import { eq, inArray } from "drizzle-orm";
import { organizationPlugins, soloOrganizations } from "@/lib/auth/organizations";
```

(these replace the `eq` and `organizationPlugins` import lines), then:

```ts
export async function deleteAccountData(account: { id: string; email: string }): Promise<void> {
	// Refuses before billing or any row is touched.
	const solo = await soloOrganizations(db, account.id);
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
	if (solo.length > 0) await db.delete(organization).where(inArray(organization.id, solo));
	await db.delete(invitation).where(eq(invitation.email, account.email.toLowerCase()));
	await db.delete(supportRequest).where(eq(supportRequest.email, account.email.toLowerCase()));
}
```

In `src/__tests__/account-purge.test.ts`, name `organization` in `notUserData`. It holds no
user id or email, so it is not a row the deletion check could find:

```ts
		organization:
			"A name and a slug, shared by its members. deleteAccountData() removes the ones only the deleted account belonged to.",
```

`member` and `invitation.inviterId` cascade from `user`. So that the suite sees rows in them,
add to the start of `seed`:

```ts
			await db.insert(schema.organization).values({
				id: "org-solo",
				name: "Solo",
				slug: "solo",
				createdAt: new Date(),
			});
			await db.insert(schema.member).values({
				id: "member-solo",
				organizationId: "org-solo",
				userId: account.id,
				role: "owner",
				createdAt: new Date(),
			});
			await db.insert(schema.invitation).values({
				id: "invitation-sent",
				organizationId: "org-solo",
				email: "guest@example.com",
				role: "member",
				status: "pending",
				expiresAt: new Date(Date.now() + 3_600_000),
				createdAt: new Date(),
				inviterId: account.id,
			});
```

`deleteAccountData()` now reads the database before it reaches billing, so the billing test
needs one. Replace its `describe` block, which also covers the two organization rules:

```ts
async function freshDb() {
	const db = await createTestDb({ schema, migrationsFolder: "drizzle" });
	state.db = db;
	return db;
}

async function seedMembers(db: Awaited<ReturnType<typeof freshDb>>, roles: string[]) {
	const createdAt = new Date();
	await db
		.insert(schema.organization)
		.values({ id: "org", name: "Acme", slug: "acme", createdAt });
	for (const [i, role] of roles.entries()) {
		const id = `u${i + 1}`;
		const email = `${id}@example.com`;
		await db
			.insert(schema.user)
			.values({ id, name: id, email, createdAt, updatedAt: createdAt });
		await db
			.insert(schema.member)
			.values({ id: `m${i + 1}`, organizationId: "org", userId: id, role, createdAt });
	}
}

describe("deleting an account with billing on", () => {
	it("stops before anything is deleted when the subscription can't be cancelled", async () => {
		await freshDb();
		state.stripeDown = true;
		await expect(deleteAccountData({ id: "u1", email: "a@example.com" })).rejects.toThrow(
			AccountDeletionBlockedError,
		);
		state.stripeDown = false;
	});
});

describe("deleting an account that belongs to an organization", () => {
	it("is refused for the only owner of one that others belong to", async () => {
		const db = await freshDb();
		await seedMembers(db, ["owner", "member"]);
		await expect(deleteAccountData({ id: "u1", email: "u1@example.com" })).rejects.toThrow(
			/only owner/,
		);
		expect(await db.select().from(schema.organization)).toHaveLength(1);
	});

	it("removes an organization nobody else belongs to", async () => {
		const db = await freshDb();
		await seedMembers(db, ["owner"]);
		await deleteAccountData({ id: "u1", email: "u1@example.com" });
		expect(await db.select().from(schema.organization)).toEqual([]);
	});
});
```

## 5. A scope for organization operations

`src/operations/organization-scope.ts`:

```ts
import {
	needsTwoFactorSetup,
	ROLE_REQUIRED_MESSAGE,
	TWO_FACTOR_REQUIRED_MESSAGE,
} from "@kornorg/auth/client";
import { type AuthorizeRequest, defineScope, OperationError } from "@kornorg/operations";
import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { member } from "@/db/schema";
import { env } from "@/env";
import { can, type Permission } from "@/lib/auth/permissions";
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
- Deleting the only owner of a shared organization is refused: the test in step 4.
