import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import type { db as appDb } from "@/db";
import * as schema from "@/db/schema";
import { setupTestDb, type TestDb } from "@/db/test-db";
import { hardenedAuthOptions, PASSWORD_RESET_POLICY } from "./hardening";
import { hashInviteCode, normalizeInviteCode } from "./signup-invite";
import { createInvite } from "./signup-invite-store";
import { USER_ADDITIONAL_FIELDS } from "./user-fields";

const LEGAL = "2026-01-01";
const BASE = "http://localhost:3000";
let ip = 0;
const resetTokens: string[] = [];

function build(db: TestDb, signupEnabled = false) {
	const hardening = hardenedAuthOptions({
		database: db as unknown as typeof appDb,
		legalVersion: LEGAL,
		signupEnabled,
		social: { google: { clientId: "id", clientSecret: "secret" } },
		appUrl: BASE,
		requireTwoFactor: false,
	});
	return betterAuth({
		database: drizzleAdapter(db, {
			provider: "pg",
			schema: {
				user: schema.user,
				session: schema.session,
				account: schema.account,
				verification: schema.verification,
				rateLimit: schema.rateLimit,
				twoFactor: schema.twoFactor,
			},
		}),
		secret: "test-secret-test-secret-test-secret-1234",
		baseURL: BASE,
		user: {
			additionalFields: USER_ADDITIONAL_FIELDS,
		},
		emailAndPassword: {
			enabled: true,
			...PASSWORD_RESET_POLICY,
			sendResetPassword: async ({ token }) => {
				resetTokens.push(token);
			},
		},
		socialProviders: hardening.socialProviders,
		account: hardening.account,
		databaseHooks: hardening.databaseHooks,
		rateLimit: hardening.rateLimit,
		plugins: hardening.plugins,
	});
}

async function post(auth: ReturnType<typeof build>, path: string, body: object, from?: string) {
	return auth.handler(
		new Request(`${BASE}/api/auth${path}`, {
			method: "POST",
			headers: {
				"content-type": "application/json",
				origin: BASE,
				"x-forwarded-for": from ?? `10.0.0.${++ip % 250}`,
			},
			body: JSON.stringify(body),
		}),
	);
}

const signUp = (auth: ReturnType<typeof build>, email: string, extra: object = {}) =>
	post(auth, "/sign-up/email", {
		email,
		password: "correct horse battery staple 9",
		name: "Someone",
		legalAcceptedVersion: LEGAL,
		...extra,
	});

const users = async (db: TestDb) => (await db.select().from(schema.user)).map((u) => u.email);

describe("sign-in hardening (typescript-template#161)", () => {
	let db: TestDb;
	setupTestDb(
		(created) => {
			db = created;
		},
		{ each: true },
	);

	it("lets a new install's first account sign up, then needs an invitation", async () => {
		const auth = build(db);
		expect((await signUp(auth, "owner@example.com")).status).toBe(200);
		const refused = await signUp(auth, "stranger@example.com");
		expect(refused.status).toBe(403);
		expect(await refused.text()).toContain("invitation only");
		expect(await users(db)).toEqual(["owner@example.com"]);
	});

	it("spends an invitation once, and only for its address", async () => {
		const auth = build(db);
		await signUp(auth, "owner@example.com");
		const open = await createInvite(db as unknown as typeof appDb, {
			expiresAt: new Date(Date.now() + 86_400_000),
		});
		expect((await signUp(auth, "a@example.com", { inviteCode: open.code })).status).toBe(200);
		expect((await signUp(auth, "b@example.com", { inviteCode: open.code })).status).toBe(403);

		const bound = await createInvite(db as unknown as typeof appDb, {
			email: "C@Example.com",
			expiresAt: new Date(Date.now() + 86_400_000),
		});
		expect((await signUp(auth, "d@example.com", { inviteCode: bound.code })).status).toBe(403);
		expect((await signUp(auth, "c@example.com", { inviteCode: bound.code })).status).toBe(200);
		const [row] = await db
			.select()
			.from(schema.signupInvite)
			.where(eq(schema.signupInvite.id, open.id));
		expect(row?.usedEmail).toBe("a@example.com");
	});

	it("refuses an expired invitation", async () => {
		const auth = build(db);
		await signUp(auth, "owner@example.com");
		const old = await createInvite(db as unknown as typeof appDb, {
			expiresAt: new Date(Date.now() - 1000),
		});
		expect((await signUp(auth, "a@example.com", { inviteCode: old.code })).status).toBe(403);
	});

	it("refuses a sign-up without the current Terms, even when sign-up is open", async () => {
		const auth = build(db, true);
		const response = await signUp(auth, "a@example.com", { legalAcceptedVersion: "old" });
		expect(response.status).toBe(400);
		expect(await users(db)).toEqual([]);
	});

	it("checks the switch and the Terms on a Google sign-up before going to Google", async () => {
		const auth = build(db);
		await signUp(auth, "owner@example.com");
		const closed = await post(auth, "/sign-in/social", {
			provider: "google",
			requestSignUp: true,
			additionalData: { legalAcceptedVersion: LEGAL },
		});
		expect(closed.status).toBe(403);
		const open = build(db, true);
		const noTerms = await post(open, "/sign-in/social", {
			provider: "google",
			requestSignUp: true,
			additionalData: {},
		});
		expect(noTerms.status).toBe(400);
		const ok = await post(open, "/sign-in/social", {
			provider: "google",
			requestSignUp: true,
			additionalData: { legalAcceptedVersion: LEGAL },
		});
		expect(ok.status).toBe(200);
		expect(((await ok.json()) as { url: string }).url).toContain("accounts.google.com");
	});

	it("counts sign-in attempts in the database, so every instance shares one budget", async () => {
		const first = build(db, true);
		const second = build(db, true);
		const statuses: number[] = [];
		for (let i = 0; i < 6; i++) {
			const auth = i % 2 === 0 ? first : second;
			const response = await post(
				auth,
				"/sign-in/email",
				{ email: "a@example.com", password: "wrong password here 123" },
				"192.0.2.7",
			);
			statuses.push(response.status);
		}
		expect(statuses.slice(0, 5)).not.toContain(429);
		expect(statuses[5]).toBe(429);
		expect((await db.select().from(schema.rateLimit)).length).toBeGreaterThan(0);
	});

	it("a password reset signs the account out everywhere", async () => {
		const auth = build(db, true);
		expect((await signUp(auth, "owner@example.com")).status).toBe(200);
		const signIn = () =>
			post(auth, "/sign-in/email", {
				email: "owner@example.com",
				password: "correct horse battery staple 9",
			});
		expect((await signIn()).status).toBe(200);
		expect((await signIn()).status).toBe(200);
		expect((await db.select().from(schema.session)).length).toBe(3);

		resetTokens.length = 0;
		await post(auth, "/request-password-reset", {
			email: "owner@example.com",
			redirectTo: "/reset-password",
		});
		expect(resetTokens).toHaveLength(1);
		const reset = await post(auth, "/reset-password", {
			token: resetTokens[0],
			newPassword: "a brand new passphrase 42",
		});
		expect(reset.status).toBe(200);
		expect(await db.select().from(schema.session)).toEqual([]);
	});

	it("the invite script makes codes the server accepts", async () => {
		// A plain-Node script, so it is imported by path rather than through the type check.
		const script = "../../../scripts/invite.mts";
		const { newInvite } = (await import(script)) as {
			newInvite: () => { code: string; codeHash: string };
		};
		const { code, codeHash } = newInvite();
		expect(hashInviteCode(normalizeInviteCode(code)!)).toBe(codeHash);
	});
});
