/**
 * What deleting an account removes (ADR-0031). Imports the schema and nothing that opens a
 * connection: every function takes the database it runs against, so account-purge.test.ts
 * runs the shipped code against the migrated schema on PGlite.
 *
 * The deletion itself is one row, `DELETE FROM "user"`: every table keyed by a user declares
 * `ON DELETE CASCADE` to `user.id`, directly or through a parent that does. A few tables
 * hold a person's id or email with no foreign key, so the cascade can't reach them; each is
 * named in EXPLICITLY_PURGED with why, and deleted here first.
 *
 * account-purge.test.ts fails when a table is added that neither cascades from `user` nor is
 * named below, so a new table can't quietly survive a deletion.
 *
 * No transaction: Neon's HTTP driver has none. The loose rows go first and the user row last,
 * so a failure part-way leaves the account in place (the person can try again) and has only
 * removed rows that were going anyway.
 */
import { eq, is, or } from "drizzle-orm";
import { getTableConfig, type PgColumn, PgTable } from "drizzle-orm/pg-core";
import type { db as appDb } from "@/db";
import * as schema from "@/db/schema";

/** Tables holding a person's id or email WITHOUT a foreign key; `purgeAccountRows` deletes them. */
export const EXPLICITLY_PURGED: Record<string, string> = {
	verification:
		"better-auth's one-time values: a password-reset token or a two-factor challenge stores the user id as its value, an email change stores the address as its identifier.",
	signup_invite:
		"Sign-up invitations exist before the account does, so they carry no user id, only the invitee's email (the bound address and the address that used it). Rows naming the account's email go.",
	support_request:
		"Support messages may come from signed-out visitors, so they carry an email, not a user id. Rows from the account's email go; the support inbox keeps its own copy of what was emailed.",
};

/** Tables that hold no one person's data. Named so adding one is a decision, not an accident. */
export const NOT_USER_DATA: Record<string, string> = {
	user: "The row itself; deleting it is the deletion.",
	rate_limit:
		"better-auth's rate-limit counters, keyed by client address and path; each window ends within minutes.",
	stripe_event:
		"Stripe events already handled: event id, type and timings, and in `context` the status and price id a subscription had before the event. No user or customer id.",
};

type AnyTable = PgTable;

export function allTables(): AnyTable[] {
	return (Object.values(schema) as unknown[]).filter((v): v is AnyTable => is(v, PgTable));
}

export function tableName(table: AnyTable): string {
	return getTableConfig(table).name;
}

/** The column that points straight at `user.id`, when there is one. */
export function directUserColumn(table: AnyTable): { column: PgColumn; onDelete?: string } | null {
	for (const fk of getTableConfig(table).foreignKeys) {
		const ref = fk.reference();
		if (getTableConfig(ref.foreignTable).name === "user" && ref.columns[0]) {
			return { column: ref.columns[0], onDelete: fk.onDelete };
		}
	}
	return null;
}

/** Does deleting the user row reach this table through ON DELETE CASCADE alone? */
export function cascadesFromUser(table: AnyTable, seen = new Set<string>()): boolean {
	const name = tableName(table);
	if (seen.has(name)) return false;
	seen.add(name);
	for (const fk of getTableConfig(table).foreignKeys) {
		if (fk.onDelete !== "cascade") continue;
		const parent = fk.reference().foreignTable;
		if (tableName(parent) === "user" || cascadesFromUser(parent, seen)) return true;
	}
	return false;
}

type Database = Pick<typeof appDb, "delete">;

/** Removes every row of the account, the user row last. */
export async function purgeAccountRows(
	database: Database,
	account: { id: string; email: string },
): Promise<void> {
	const email = account.email.toLowerCase();
	await database
		.delete(schema.verification)
		.where(
			or(
				eq(schema.verification.value, account.id),
				eq(schema.verification.identifier, account.email),
			),
		);
	await database
		.delete(schema.signupInvite)
		.where(or(eq(schema.signupInvite.usedEmail, email), eq(schema.signupInvite.email, email)));
	await database.delete(schema.supportRequest).where(eq(schema.supportRequest.email, email));
	// Every user-keyed table cascades from this row (asserted by account-purge.test.ts).
	await database.delete(schema.user).where(eq(schema.user.id, account.id));
}
