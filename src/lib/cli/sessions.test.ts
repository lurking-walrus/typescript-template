import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { cliSession } from "@/db/schema";
import { createTestDb, insertUser, type TestDb } from "@/db/test-db";
import { OOB_REDIRECT_URI, pkceChallenge } from "./oauth";
import {
	authenticateAccessToken,
	createAuthCode,
	exchangeCode,
	listCliSessions,
	refreshSession,
	revokeByRefreshToken,
	signOutCliSession,
	type TokenPair,
} from "./sessions";

const testDb = vi.hoisted(() => ({ db: undefined as unknown as TestDb }));
vi.mock("@/db", () => testDb);

const VERIFIER = "v".repeat(43);
const REDIRECT = "http://127.0.0.1:5000/callback";

async function signIn(userId: string, device = "Laptop"): Promise<TokenPair> {
	const code = await createAuthCode(userId, {
		codeChallenge: pkceChallenge(VERIFIER),
		redirectUri: REDIRECT,
		deviceName: device,
	});
	const pair = await exchangeCode({ code, codeVerifier: VERIFIER, redirectUri: REDIRECT });
	if ("error" in pair) throw new Error(pair.error_description);
	return pair;
}

let ada: string;
let bob: string;

beforeAll(async () => {
	testDb.db = await createTestDb();
	ada = await insertUser(testDb.db, "ada@example.com");
	bob = await insertUser(testDb.db, "bob@example.com");
});

describe("authorization code exchange", () => {
	it("issues a token pair and stores only hashes", async () => {
		const pair = await signIn(ada);
		expect(pair).toMatchObject({ token_type: "Bearer", expires_in: 3600 });
		expect(pair.refresh_expires_in).toBe(90 * 24 * 3600);
		const rows = await testDb.db.select().from(cliSession);
		const stored = JSON.stringify(rows);
		expect(stored).not.toContain(pair.access_token);
		expect(stored).not.toContain(pair.refresh_token);
		expect(await authenticateAccessToken(pair.access_token)).toMatchObject({
			id: ada,
			email: "ada@example.com",
		});
	});

	it("rejects a wrong PKCE verifier and burns the code", async () => {
		const code = await createAuthCode(ada, {
			codeChallenge: pkceChallenge(VERIFIER),
			redirectUri: REDIRECT,
			deviceName: "x",
		});
		const wrong = await exchangeCode({ code, codeVerifier: "w".repeat(43), redirectUri: REDIRECT });
		expect(wrong).toMatchObject({ error: "invalid_grant" });
		// The right verifier no longer helps: a code works once.
		const retry = await exchangeCode({ code, codeVerifier: VERIFIER, redirectUri: REDIRECT });
		expect(retry).toMatchObject({ error: "invalid_grant" });
	});

	it("rejects a different redirect URI and a second use", async () => {
		const code = await createAuthCode(ada, {
			codeChallenge: pkceChallenge(VERIFIER),
			redirectUri: REDIRECT,
			deviceName: "x",
		});
		expect(
			await exchangeCode({ code, codeVerifier: VERIFIER, redirectUri: "http://127.0.0.1:6000/cb" }),
		).toMatchObject({ error: "invalid_grant" });

		const again = await createAuthCode(ada, {
			codeChallenge: pkceChallenge(VERIFIER),
			redirectUri: REDIRECT,
			deviceName: "x",
		});
		expect(
			await exchangeCode({ code: again, codeVerifier: VERIFIER, redirectUri: REDIRECT }),
		).not.toHaveProperty("error");
		expect(
			await exchangeCode({ code: again, codeVerifier: VERIFIER, redirectUri: REDIRECT }),
		).toMatchObject({
			error: "invalid_grant",
		});
	});

	it("accepts a short out-of-band code typed in lower case", async () => {
		const code = await createAuthCode(ada, {
			codeChallenge: pkceChallenge(VERIFIER),
			redirectUri: OOB_REDIRECT_URI,
			deviceName: "SSH box",
		});
		expect(code).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
		const pair = await exchangeCode({
			code: code.toLowerCase().replace("-", ""),
			codeVerifier: VERIFIER,
			redirectUri: OOB_REDIRECT_URI,
		});
		expect(pair).not.toHaveProperty("error");
	});
});

describe("refresh", () => {
	it("rotates: the new pair works, the old refresh token doesn't", async () => {
		const first = await signIn(ada);
		const second = await refreshSession(first.refresh_token);
		if ("error" in second) throw new Error(second.error_description);
		expect(second.refresh_token).not.toBe(first.refresh_token);
		expect(await authenticateAccessToken(second.access_token)).not.toBeNull();
		// The replaced access token stops working too.
		expect(await authenticateAccessToken(first.access_token)).toBeNull();
		expect(await refreshSession(first.refresh_token)).toMatchObject({ error: "invalid_grant" });
	});

	it("only one of two concurrent refreshes wins", async () => {
		const pair = await signIn(ada);
		const results = await Promise.all([
			refreshSession(pair.refresh_token),
			refreshSession(pair.refresh_token),
		]);
		expect(results.filter((r) => !("error" in r))).toHaveLength(1);
	});

	it("expires after the idle lifetime", async () => {
		const pair = await signIn(ada);
		const auth = await authenticateAccessToken(pair.access_token);
		await testDb.db
			.update(cliSession)
			.set({
				refreshExpiresAt: new Date(Date.now() - 1000),
				accessExpiresAt: new Date(Date.now() - 1000),
			})
			.where(eq(cliSession.id, auth?.sessionId ?? ""));
		expect(await authenticateAccessToken(pair.access_token)).toBeNull();
		expect(await refreshSession(pair.refresh_token)).toMatchObject({ error: "invalid_grant" });
	});
});

describe("signed-out devices", () => {
	it("denies a device signed out in Settings", async () => {
		const pair = await signIn(ada, "Revoked");
		const id = (await authenticateAccessToken(pair.access_token))?.sessionId ?? "";
		expect(await signOutCliSession(ada, id)).toBe(true);
		expect(await authenticateAccessToken(pair.access_token)).toBeNull();
		expect(await refreshSession(pair.refresh_token)).toMatchObject({ error: "invalid_grant" });
		expect((await listCliSessions(ada)).map((d) => d.id)).not.toContain(id);
	});

	it("denies a device after `logout`", async () => {
		const pair = await signIn(ada);
		await revokeByRefreshToken(pair.refresh_token);
		expect(await authenticateAccessToken(pair.access_token)).toBeNull();
		expect(await refreshSession(pair.refresh_token)).toMatchObject({ error: "invalid_grant" });
	});
});

describe("isolation between users", () => {
	it("lists only the user's own devices and lets only them sign one out", async () => {
		const adas = await signIn(ada, "Ada's phone");
		const bobs = await signIn(bob, "Bob's laptop");
		const bobSession = (await authenticateAccessToken(bobs.access_token))?.sessionId ?? "";

		expect((await listCliSessions(ada)).map((d) => d.deviceName)).not.toContain("Bob's laptop");
		expect((await listCliSessions(bob)).map((d) => d.deviceName)).toEqual(["Bob's laptop"]);

		// Ada can't sign Bob's device out, even with its id.
		expect(await signOutCliSession(ada, bobSession)).toBe(false);
		expect(await authenticateAccessToken(bobs.access_token)).toMatchObject({ id: bob });
		// Each token resolves to its own user.
		expect(await authenticateAccessToken(adas.access_token)).toMatchObject({ id: ada });
	});
});
