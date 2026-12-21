import { and, desc, eq, gt, isNull, or } from "drizzle-orm";
import type { db as appDb } from "@/db";
import { signupInvite } from "@/db/schema";
import {
	generateInviteCode,
	hashInviteCode,
	type InviteStore,
	normalizeInviteCode,
} from "./signup-invite";

type Database = typeof appDb;

const live = (now: Date) =>
	and(isNull(signupInvite.usedAt), isNull(signupInvite.revokedAt), gt(signupInvite.expiresAt, now));

/** What the sign-up hooks use. `redeem` is one atomic UPDATE, so one caller wins. */
export function createDatabaseInviteStore(database: Database | (() => Database)): InviteStore {
	const get = () => (typeof database === "function" ? database() : database);
	return {
		async isRedeemable(codeHash, email) {
			const rows = await get()
				.select({ id: signupInvite.id })
				.from(signupInvite)
				.where(
					and(
						eq(signupInvite.codeHash, codeHash),
						live(new Date()),
						email === undefined
							? undefined
							: or(isNull(signupInvite.email), eq(signupInvite.email, email)),
					),
				)
				.limit(1);
			return rows.length > 0;
		},
		async redeem(codeHash, email) {
			const now = new Date();
			const rows = await get()
				.update(signupInvite)
				.set({ usedAt: now, usedEmail: email })
				.where(
					and(
						eq(signupInvite.codeHash, codeHash),
						live(now),
						or(isNull(signupInvite.email), eq(signupInvite.email, email)),
					),
				)
				.returning({ id: signupInvite.id });
			return rows.length === 1;
		},
	};
}

/** Issue an invitation. The code is returned once, here, and stored nowhere. */
export async function createInvite(
	database: Database,
	input: { email?: string | null; note?: string | null; expiresAt: Date },
): Promise<{ id: string; code: string; expiresAt: Date }> {
	const code = generateInviteCode();
	const normalized = normalizeInviteCode(code);
	if (!normalized) throw new Error("Generated an invalid invitation code.");
	const [row] = await database
		.insert(signupInvite)
		.values({
			codeHash: hashInviteCode(normalized),
			email: input.email?.trim().toLowerCase() || null,
			note: input.note?.trim() || null,
			expiresAt: input.expiresAt,
		})
		.returning({ id: signupInvite.id });
	if (!row) throw new Error("Could not save the invitation.");
	return { id: row.id, code, expiresAt: input.expiresAt };
}

/** Newest first. There is no code to show, because none is stored. */
export async function listInvites(database: Database, limit = 100) {
	return database.select().from(signupInvite).orderBy(desc(signupInvite.createdAt)).limit(limit);
}

/** Revoke an unused invitation. False when it doesn't exist or was already used. */
export async function revokeInvite(database: Database, id: string): Promise<boolean> {
	const rows = await database
		.update(signupInvite)
		.set({ revokedAt: new Date() })
		.where(
			and(eq(signupInvite.id, id), isNull(signupInvite.usedAt), isNull(signupInvite.revokedAt)),
		)
		.returning({ id: signupInvite.id });
	return rows.length === 1;
}
