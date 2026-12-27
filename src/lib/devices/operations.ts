import { desc, eq, gt, isNull } from "drizzle-orm";
import { z } from "zod/v4";
import { db } from "@/db";
import { cliSession } from "@/db/schema";
import { ownedBy } from "@/lib/auth/ownership";
import { OperationError, timestamp } from "@/lib/operations";
import { defineOperation } from "@/operations/scope";

/**
 * The devices signed in with `<cli> login`: the example of a list, an id from the caller and
 * a destructive action (ADR-0033). Issuing and checking the tokens is src/lib/cli/sessions.ts.
 */

const device = z.object({
	id: z.string(),
	name: z.string(),
	/** The device making this call. */
	current: z.boolean(),
	createdAt: timestamp(),
	lastUsedAt: timestamp().nullable(),
});

const columns = {
	id: cliSession.id,
	name: cliSession.deviceName,
	createdAt: cliSession.createdAt,
	lastUsedAt: cliSession.lastUsedAt,
};

export const listDevices = defineOperation({
	name: "devices.list",
	description:
		"List the devices signed in to this account with the command-line tool, most recently used first.",
	role: "user",
	effect: "read",
	input: z.object({}),
	output: z.object({ items: z.array(device) }),
	async run({ actor }) {
		const rows = await db
			.select(columns)
			.from(cliSession)
			.where(
				ownedBy(
					cliSession.userId,
					actor.userId,
					isNull(cliSession.revokedAt),
					gt(cliSession.refreshExpiresAt, new Date()),
				),
			)
			.orderBy(desc(cliSession.lastUsedAt));
		return { items: rows.map((row) => ({ ...row, current: row.id === actor.credentialId })) };
	},
});

const signedIn = (userId: string, id: string) =>
	ownedBy(cliSession.userId, userId, eq(cliSession.id, id), isNull(cliSession.revokedAt));

/** Another account's device reads exactly like one that doesn't exist. */
function found(row: Omit<z.input<typeof device>, "current"> | undefined, credentialId: string) {
	if (!row) throw new OperationError("not_found", "That device isn't signed in.");
	return { device: { ...row, current: row.id === credentialId } };
}

export const signOutDevice = defineOperation({
	name: "devices.signOut",
	description:
		"Sign one device out of this account. It stops working at once and has to sign in again. Get the id from the device list.",
	role: "user",
	effect: "destructive",
	input: z.object({ id: z.string().min(1).max(64) }),
	output: z.object({ device }),
	async run({ actor }, { id }) {
		const [row] = await db
			.update(cliSession)
			.set({ revokedAt: new Date() })
			.where(signedIn(actor.userId, id))
			.returning(columns);
		return found(row, actor.credentialId);
	},
	async dryRun({ actor }, { id }) {
		const [row] = await db.select(columns).from(cliSession).where(signedIn(actor.userId, id));
		return found(row, actor.credentialId);
	},
});
