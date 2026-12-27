import { eq } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { cliSession } from "@/db/schema";
import { createTestDb, insertUser, type TestDb } from "@/db/test-db";
import { sha256Hex } from "@/lib/cli/oauth";
import { authenticateAccessToken } from "@/lib/cli/sessions";
import type { AppContext } from "@/operations/scope";
import { listDevices, signOutDevice } from "./operations";

const testDb = vi.hoisted(() => ({ db: undefined as unknown as TestDb }));
vi.mock("@/db", () => testDb);
vi.mock("@/env", () => ({ env: { REQUIRE_TWO_FACTOR: true } }));

let ada: string;
let bob: string;

const as = (id: string, credentialId = "session-1"): AppContext => ({
	actor: { userId: id, via: "web", credentialId },
	user: { id, name: "A", email: "a@example.com", role: "user", twoFactorEnabled: true },
});

async function device(userId: string, name: string) {
	const later = new Date(Date.now() + 3_600_000);
	const token = `clia_${crypto.randomUUID()}`;
	const [row] = await testDb.db
		.insert(cliSession)
		.values({
			userId,
			deviceName: name,
			accessTokenHash: sha256Hex(token),
			accessExpiresAt: later,
			refreshTokenHash: crypto.randomUUID(),
			refreshExpiresAt: later,
		})
		.returning({ id: cliSession.id });
	return { id: row?.id ?? "", token };
}

const isSignedIn = async (token: string) => (await authenticateAccessToken(token)) !== null;

beforeAll(async () => {
	testDb.db = await createTestDb();
	ada = await insertUser(testDb.db, "ada@example.com");
	bob = await insertUser(testDb.db, "bob@example.com");
});
beforeEach(() => testDb.db.delete(cliSession));

describe("devices", () => {
	it("lists only the caller's own, marks the calling one, and leaks no hash", async () => {
		const phone = await device(ada, "Phone");
		await device(ada, "Laptop");
		await device(bob, "Bob's");
		const { items } = await listDevices.run(as(ada, phone.id), {});
		expect(items.map((d) => [d.name, d.current]).sort()).toEqual([
			["Laptop", false],
			["Phone", true],
		]);
		expect(Object.keys(items[0] ?? {}).sort()).toEqual([
			"createdAt",
			"current",
			"id",
			"lastUsedAt",
			"name",
		]);
	});

	it("signs a device out once, and a dry run doesn't", async () => {
		const phone = await device(ada, "Phone");
		const preview = await signOutDevice.run(as(ada), { id: phone.id }, { dryRun: true });
		expect(preview.device.name).toBe("Phone");
		expect(await isSignedIn(phone.token)).toBe(true);

		await signOutDevice.run(as(ada), { id: phone.id });
		expect(await isSignedIn(phone.token)).toBe(false);
		expect((await listDevices.run(as(ada), {})).items).toEqual([]);
		await expect(signOutDevice.run(as(ada), { id: phone.id })).rejects.toMatchObject({
			code: "not_found",
		});
	});

	it("answers the same for another account's device as for one that doesn't exist", async () => {
		const bobs = await device(bob, "Bob's");
		const refusals = [bobs.id, "nope"].flatMap((id) => [
			signOutDevice.run(as(ada), { id }),
			signOutDevice.run(as(ada), { id }, { dryRun: true }),
		]);
		for (const refusal of refusals) {
			await expect(refusal).rejects.toMatchObject({
				code: "not_found",
				message: "That device isn't signed in.",
			});
		}
		const [row] = await testDb.db.select().from(cliSession).where(eq(cliSession.id, bobs.id));
		expect(row?.revokedAt).toBeNull();
	});
});
