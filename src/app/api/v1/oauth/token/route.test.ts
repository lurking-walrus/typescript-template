import { beforeAll, describe, expect, it, vi } from "vitest";
import { createTestDb, insertUser, type TestDb } from "@/db/test-db";
import { handleApiRequest } from "@/lib/cli/api";
import { CLI_CLIENT_ID } from "@/lib/cli/identity";
import { pkceChallenge } from "@/lib/cli/oauth";
import { createAuthCode } from "@/lib/cli/sessions";
import { POST as revoke } from "../revoke/route";
import { POST as token } from "./route";

const testDb = vi.hoisted(() => ({ db: undefined as unknown as TestDb }));
vi.mock("@/db", () => testDb);
const twoFactor = vi.hoisted(() => ({ required: false }));
vi.mock("@/env", () => ({
	env: {
		get REQUIRE_TWO_FACTOR() {
			return twoFactor.required;
		},
	},
}));

/**
 * The CLI's HTTP contract end to end against real SQL: code exchange, the
 * bearer-only /api/v1, refresh rotation and logout.
 */

const VERIFIER = "z".repeat(43);
const REDIRECT = "http://127.0.0.1:5000/callback";
const BASE = "http://localhost:3000/api/v1";

const post = (handler: (r: Request) => Promise<Response>, path: string, body: unknown) =>
	handler(
		new Request(`${BASE}${path}`, {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify(body),
		}),
	);

const me = (headers: Record<string, string>, init: RequestInit = {}) =>
	handleApiRequest(new Request(`${BASE}/me`, { ...init, headers }));

let userId: string;

beforeAll(async () => {
	testDb.db = await createTestDb();
	userId = await insertUser(testDb.db, "ada@example.com");
});

async function login() {
	const code = await createAuthCode(userId, {
		codeChallenge: pkceChallenge(VERIFIER),
		redirectUri: REDIRECT,
		deviceName: "Laptop",
	});
	const res = await post(token, "/oauth/token", {
		grant_type: "authorization_code",
		client_id: CLI_CLIENT_ID,
		code,
		code_verifier: VERIFIER,
		redirect_uri: REDIRECT,
	});
	expect(res.status).toBe(200);
	expect(res.headers.get("cache-control")).toBe("no-store");
	return (await res.json()) as { access_token: string; refresh_token: string };
}

describe("token endpoint", () => {
	it("rejects other clients, unknown grants and a bad verifier", async () => {
		expect(
			(await post(token, "/oauth/token", { grant_type: "password", client_id: CLI_CLIENT_ID }))
				.status,
		).toBe(400);
		const code = await createAuthCode(userId, {
			codeChallenge: pkceChallenge(VERIFIER),
			redirectUri: REDIRECT,
			deviceName: "x",
		});
		const res = await post(token, "/oauth/token", {
			grant_type: "authorization_code",
			client_id: CLI_CLIENT_ID,
			code,
			code_verifier: "y".repeat(43),
			redirect_uri: REDIRECT,
		});
		expect(res.status).toBe(400);
		expect(await res.json()).toMatchObject({ error: "invalid_grant" });
		expect(
			(
				await post(token, "/oauth/token", {
					grant_type: "refresh_token",
					client_id: "other-cli",
					refresh_token: "clir_".padEnd(40, "x"),
				})
			).status,
		).toBe(400);
	});

	it("accepts a form-encoded body", async () => {
		const res = await token(
			new Request(`${BASE}/oauth/token`, {
				method: "POST",
				headers: { "content-type": "application/x-www-form-urlencoded" },
				body: new URLSearchParams({
					grant_type: "refresh_token",
					client_id: CLI_CLIENT_ID,
					refresh_token: "clir_".padEnd(40, "x"),
				}),
			}),
		);
		expect(await res.json()).toMatchObject({ error: "invalid_grant" });
	});
});

describe("/api/v1/me", () => {
	it("serves the bearer token's user and never a cookie session", async () => {
		const pair = await login();
		const ok = await me({ authorization: `Bearer ${pair.access_token}` });
		expect(ok.status).toBe(200);
		expect(ok.headers.get("cache-control")).toBe("private, no-store");
		expect(await ok.json()).toEqual({
			user: { id: userId, name: "ada", email: "ada@example.com", emailVerified: false },
		});

		const cookieOnly = await me({ cookie: "better-auth.session_token=abc" });
		expect(cookieOnly.status).toBe(401);
		expect((await cookieOnly.json()).error).toMatch(/login/);
		// A refresh token is not an access token.
		expect((await me({ authorization: `Bearer ${pair.refresh_token}` })).status).toBe(401);
	});

	it("refuses a token while the account still has to set up two-factor (ADR-0030)", async () => {
		const pair = await login();
		twoFactor.required = true;
		try {
			const refused = await me({ authorization: `Bearer ${pair.access_token}` });
			expect(refused.status).toBe(403);
			expect(await refused.json()).toMatchObject({
				error: "two_factor_required",
				code: "two_factor_required",
			});
		} finally {
			twoFactor.required = false;
		}
	});

	it("validates a write and returns the issues", async () => {
		const pair = await login();
		const headers = {
			authorization: `Bearer ${pair.access_token}`,
			"content-type": "application/json",
		};
		const bad = await me(headers, { method: "PATCH", body: JSON.stringify({ name: " " }) });
		expect(bad.status).toBe(422);
		expect(await bad.json()).toMatchObject({ issues: [{ path: "name" }] });

		const good = await me(headers, { method: "PATCH", body: JSON.stringify({ name: "Ada L." }) });
		expect((await good.json()).user.name).toBe("Ada L.");
	});

	it("stops working after refresh rotation and after logout", async () => {
		const pair = await login();
		const refreshed = await post(token, "/oauth/token", {
			grant_type: "refresh_token",
			client_id: CLI_CLIENT_ID,
			refresh_token: pair.refresh_token,
		});
		const next = (await refreshed.json()) as { access_token: string; refresh_token: string };
		expect((await me({ authorization: `Bearer ${pair.access_token}` })).status).toBe(401);
		expect((await me({ authorization: `Bearer ${next.access_token}` })).status).toBe(200);

		expect((await post(revoke, "/oauth/revoke", { token: next.refresh_token })).status).toBe(200);
		expect((await me({ authorization: `Bearer ${next.access_token}` })).status).toBe(401);
		// Revoking an unknown token still answers 200 (RFC 7009).
		expect((await post(revoke, "/oauth/revoke", { token: "nope" })).status).toBe(200);
	});
});
