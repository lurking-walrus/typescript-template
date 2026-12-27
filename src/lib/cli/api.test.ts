import { beforeAll, describe, expect, it, vi } from "vitest";
import { cliSession } from "@/db/schema";
import { createTestDb, insertUser, type TestDb } from "@/db/test-db";
import { handleApiRequest, openApiDocument } from "./api";
import { sha256Hex } from "./oauth";

const testDb = vi.hoisted(() => ({ db: undefined as unknown as TestDb }));
vi.mock("@/db", () => testDb);
vi.mock("@/env", () => ({ env: { REQUIRE_TWO_FACTOR: false } }));

/** `/api/v1` as an installed CLI sees it, against real SQL. */

let userId: string;
const ids: string[] = [];
const TOKEN = `clia_${"t".repeat(40)}`;

async function call(
	method: string,
	path: string,
	body?: string,
	token = TOKEN,
	headers: Record<string, string> = {},
) {
	const response = await handleApiRequest(
		new Request(`http://localhost:3000/api/v1${path}`, {
			method,
			body,
			headers: { authorization: `Bearer ${token}`, "content-type": "application/json", ...headers },
		}),
	);
	return { status: response.status, headers: response.headers, body: await response.json() };
}

beforeAll(async () => {
	testDb.db = await createTestDb();
	userId = await insertUser(testDb.db, "ada@example.com");
	const later = new Date(Date.now() + 3_600_000);
	// The first two in the same millisecond, so paging depends on the id as well.
	for (const [i, createdAt] of [3000, 3000, 2000, 1000].entries()) {
		const [row] = await testDb.db
			.insert(cliSession)
			.values({
				userId,
				deviceName: `Device ${i}`,
				accessTokenHash: i === 0 ? sha256Hex(TOKEN) : crypto.randomUUID(),
				accessExpiresAt: later,
				refreshTokenHash: crypto.randomUUID(),
				refreshExpiresAt: later,
				createdAt: new Date(createdAt),
			})
			.returning({ id: cliSession.id });
		ids.push(row?.id ?? "");
	}
});

describe("/api/v1", () => {
	it("answers installed CLIs as before, with a code added to errors", async () => {
		const me = await call("GET", "/me");
		expect(me.status).toBe(200);
		expect(me.headers.get("cache-control")).toBe("private, no-store");
		expect(me.body).toEqual({
			user: { id: userId, name: "ada", email: "ada@example.com", emailVerified: false },
		});
		expect((await call("PATCH", "/me", '{"name":"Ada L."}')).body.user.name).toBe("Ada L.");

		const invalid = await call("PATCH", "/me", '{"name":" "}');
		expect(invalid.status).toBe(422);
		expect(invalid.body).toEqual({
			code: "invalid",
			error: "Validation failed.",
			issues: [{ path: "name", message: "Enter a name." }],
		});
		expect(await call("PATCH", "/me", "{")).toMatchObject({
			status: 400,
			body: { code: "bad_request", error: "Body must be JSON." },
		});

		const signedOut = await call("GET", "/me", undefined, "clia_".padEnd(45, "x"));
		expect(signedOut.status).toBe(401);
		expect(signedOut.headers.get("www-authenticate")).toContain("Bearer");
		expect(signedOut.body).toEqual({
			code: "unauthenticated",
			error: expect.stringMatching(/login$/),
		});
	});

	it("pages through a list without repeating or skipping", async () => {
		const seen: string[] = [];
		let query = "?limit=1";
		for (let i = 0; i < ids.length; i++) {
			const { body } = await call("GET", `/devices${query}`);
			expect(body.items).toHaveLength(1);
			seen.push(body.items[0].id);
			query = `?limit=1&cursor=${body.nextCursor}`;
			if (i === ids.length - 1) expect(body.nextCursor).toBeNull();
		}
		expect([...seen].sort()).toEqual([...ids].sort());
		expect(seen.slice(2)).toEqual(ids.slice(2));
		expect((await call("GET", "/devices")).body.nextCursor).toBeNull();
		for (const bad of ["?limit=0", "?limit=ten", "?cursor=made-up"]) {
			expect((await call("GET", `/devices${bad}`)).status, bad).toBe(422);
		}
	});

	it("signs a device out, once, and only for real without Dry-Run", async () => {
		const path = `/devices/${ids[3]}`;
		const dry = (method: string, to: string, value: string, body?: string) =>
			call(method, to, body, TOKEN, { "Dry-Run": value });
		const tried = await dry("DELETE", path, "true");
		expect(tried.body.device.name).toBe("Device 3");
		// The CLI treats an answer without this header as a change that was made.
		expect(tried.headers.get("dry-run")).toBe("true");
		expect((await dry("DELETE", path, "yes")).status).toBe(422);
		expect((await dry("PATCH", "/me", "true", '{"name":"Nope"}')).body.user.name).toBe("Nope");
		expect((await call("GET", "/me")).body.user.name).not.toBe("Nope");
		expect((await call("GET", "/devices")).body.items).toHaveLength(4);
		// Refused, not done: a checkout has no dry run.
		const refused = await dry("POST", "/billing/checkout", "true", '{"priceId":"price_x"}');
		expect(refused).toMatchObject({ status: 422, body: { code: "invalid" } });
		const done = await call("DELETE", path);
		expect(done.status).toBe(200);
		expect(done.headers.has("dry-run")).toBe(false);
		expect(await call("DELETE", path)).toMatchObject({ status: 404, body: { code: "not_found" } });
		expect((await call("GET", "/devices")).body.items).toHaveLength(3);
	});
});

describe("openapi.json", () => {
	it("is up to date (run `pnpm api:generate` after changing an operation)", async () => {
		await expect(`${JSON.stringify(openApiDocument(), null, 2)}\n`).toMatchFileSnapshot(
			"./openapi.json",
		);
	});
});
