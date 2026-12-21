import { and, eq, type SQL } from "drizzle-orm";
import type { PgColumn, PgTable } from "drizzle-orm/pg-core";
import type { db as appDb } from "@/db";

/**
 * Per-record authorization: a row is only ever read, changed or pointed at by its owner
 * (ADR-0031). Tenant scoping is a `WHERE user_id = ?` in every query, with no row-level
 * security behind it, so these two helpers are how a query states it, and
 * src/__tests__/tenant-isolation.test.ts calls every route and action as another account to
 * check that each one does.
 *
 *   db.update(note).set(…).where(ownedBy(note.userId, userId, eq(note.id, id)))
 *   await assertOwnedRefs(db, userId, [{ table: note, label: "Note", id: input.noteId }]);
 */

type Database = Pick<typeof appDb, "select">;

/** `user_id = userId AND …conditions`. Use it for every read and write of a user's rows. */
export function ownedBy(userColumn: PgColumn, userId: string, ...conditions: SQL[]): SQL {
	return and(eq(userColumn, userId), ...conditions) as SQL;
}

/** Another account's id reads exactly like an id that doesn't exist (no "it's someone else's"). */
export class NotOwnedError extends Error {
	override name = "NotOwnedError";
}

/** A table whose rows each belong to one user. */
export type OwnedTable = PgTable & { id: PgColumn; userId: PgColumn };

export type OwnedRef = { table: OwnedTable; label: string; id: string | null | undefined };

/**
 * Checks every id a client sent that names another row (a note's folder, an invoice's
 * customer). The database checks that a foreign key EXISTS, not whose row it is, so without
 * this an id from another account writes a row joined to that account's data. Empty ids are
 * skipped. Throws `NotOwnedError("<label> not found")`.
 */
export async function assertOwnedRefs(
	database: Database,
	userId: string,
	refs: OwnedRef[],
): Promise<void> {
	for (const { table, label, id } of refs) {
		if (!id) continue;
		const [found] = await database
			.select({ id: table.id })
			.from(table)
			.where(ownedBy(table.userId, userId, eq(table.id, id)))
			.limit(1);
		if (!found) throw new NotOwnedError(`${label} not found`);
	}
}
