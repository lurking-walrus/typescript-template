import {
	decodeCursor,
	OperationError,
	page,
	pageInput,
	timestamp,
	toPage,
} from "@kornorg/operations";
import { and, desc, eq, gt, isNull, lt, or, type SQL } from "drizzle-orm";
import { z } from "zod/v4";
import { db } from "@/db";
import { cliSession } from "@/db/schema";
import { ownedBy } from "@/lib/auth/ownership";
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

/** Rows after this position in the list. The id settles two sign-ins in the same moment. */
const olderThan = (createdAt: Date, id: string) =>
	or(
		lt(cliSession.createdAt, createdAt),
		and(eq(cliSession.createdAt, createdAt), lt(cliSession.id, id)),
	) as SQL;

export const listDevices = defineOperation({
	name: "devices.list",
	description:
		"List the devices signed in to this account with the command-line tool, newest sign-in first.",
	role: "user",
	effect: "read",
	http: { method: "GET", path: "/devices" },
	input: z.object(pageInput),
	output: page(device),
	async run({ actor }, { limit, cursor }) {
		const after = decodeCursor(cursor, z.tuple([z.iso.datetime(), z.string()]));
		const rows = await db
			.select(columns)
			.from(cliSession)
			.where(
				ownedBy(
					cliSession.userId,
					actor.userId,
					isNull(cliSession.revokedAt),
					gt(cliSession.refreshExpiresAt, new Date()),
					...(after ? [olderThan(new Date(after[0]), after[1])] : []),
				),
			)
			.orderBy(desc(cliSession.createdAt), desc(cliSession.id))
			.limit(limit + 1);
		return toPage(
			rows.map((row) => ({ ...row, current: row.id === actor.credentialId })),
			limit,
			(row) => [row.createdAt.toISOString(), row.id],
		);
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
	http: { method: "DELETE", path: "/devices/{id}" },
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
