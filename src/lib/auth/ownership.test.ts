import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import type { db as appDb } from "@/db";
import * as schema from "@/db/schema";
import { createTestDb, insertUser, type TestDb } from "@/db/test-db";
import { assertOwnedRefs, NotOwnedError, type OwnedTable, ownedBy } from "./ownership";

/** Ownership helpers against real Postgres (PGlite), using the subscription table as the example. */
describe("ownership (ADR-0031)", () => {
	let db: TestDb;
	let alice: string;
	let bob: string;
	beforeAll(async () => {
		db = await createTestDb();
		alice = await insertUser(db, "alice@example.com");
		bob = await insertUser(db, "bob@example.com");
		for (const [id, userId] of [
			["sub_alice", alice],
			["sub_bob", bob],
		] as const) {
			await db
				.insert(schema.subscription)
				.values({ id, userId, stripeCustomerId: `cus_${id}`, status: "active" });
		}
	});

	it("ownedBy scopes a read to the owner", async () => {
		const rows = await db
			.select()
			.from(schema.subscription)
			.where(ownedBy(schema.subscription.userId, bob, eq(schema.subscription.id, "sub_alice")));
		expect(rows).toEqual([]);
		const own = await db
			.select()
			.from(schema.subscription)
			.where(ownedBy(schema.subscription.userId, alice));
		expect(own.map((r) => r.id)).toEqual(["sub_alice"]);
	});

	it("assertOwnedRefs reads another account's id as not found, and skips empty ids", async () => {
		const table = schema.subscription as unknown as OwnedTable;
		const database = db as unknown as typeof appDb;
		await expect(
			assertOwnedRefs(database, alice, [{ table, label: "Subscription", id: "sub_alice" }]),
		).resolves.toBeUndefined();
		await expect(
			assertOwnedRefs(database, bob, [{ table, label: "Subscription", id: "sub_alice" }]),
		).rejects.toThrow(new NotOwnedError("Subscription not found"));
		await expect(
			assertOwnedRefs(database, bob, [{ table, label: "Subscription", id: "sub_nope" }]),
		).rejects.toThrow("Subscription not found");
		await expect(
			assertOwnedRefs(database, bob, [{ table, label: "Subscription", id: null }]),
		).resolves.toBeUndefined();
	});
});
