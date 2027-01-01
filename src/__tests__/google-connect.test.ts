import { createAuth } from "@kornorg/auth";
import { signInMethodsWiringProblems } from "@kornorg/auth/google";
import { createTestDb } from "@kornorg/auth/testing";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import * as schema from "@/db/schema";
import { authOptions } from "@/lib/auth-options";

/**
 * Connecting Google to an account that already has a password, on the options this app runs
 * with, with Google's token answer stubbed. The rules are `@kornorg/auth`'s and are tested
 * there; this is what an app made from this template relies on.
 */
const state = vi.hoisted(() => {
	delete process.env.SKIP_ENV_VALIDATION;
	process.env.DATABASE_URL ??= "postgres://localhost:5432/test";
	process.env.BETTER_AUTH_SECRET ??= "x".repeat(40);
	return { db: undefined as unknown };
});
vi.mock("@/db", () => ({
	get db() {
		return state.db;
	},
}));
vi.mock("@/lib/email", () => ({ sendEmail: async () => {} }));

// Building the database from the migrations passes 5 seconds on a CI runner.
vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 });

const BASE = "http://localhost:3000";
const password = "correct horse battery staple 9";

function build() {
	return createAuth({
		...authOptions(),
		nextCookies: false,
		baseURL: BASE,
		signupEnabled: true,
		social: { google: { clientId: "test-client", clientSecret: "test-secret" } },
	});
}
let auth: ReturnType<typeof build>;
let db: Awaited<ReturnType<typeof createTestDb<typeof schema>>>;

beforeAll(async () => {
	db = await createTestDb({ schema, migrationsFolder: "drizzle" });
	state.db = db;
	auth = build();
});
afterAll(() => vi.unstubAllGlobals());

function stubGoogle(email: string, verified = true) {
	const claims = { sub: `g-${email}`, email, email_verified: verified, name: "Ada" };
	const part = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
	vi.stubGlobal("fetch", async () =>
		Response.json({
			access_token: "access",
			id_token: `${part({ alg: "RS256" })}.${part(claims)}.x`,
			token_type: "Bearer",
			expires_in: 3600,
		}),
	);
}

function browser() {
	const jar = new Map<string, string>();
	async function send(path: string, body?: object) {
		const response = await auth.handler(
			new Request(`${BASE}/api/auth${path}`, {
				...(body ? { method: "POST", body: JSON.stringify(body) } : {}),
				headers: {
					"content-type": "application/json",
					origin: BASE,
					cookie: [...jar].map(([name, value]) => `${name}=${value}`).join("; "),
				},
			}),
		);
		for (const line of response.headers.getSetCookie()) {
			const [pair = ""] = line.split(";");
			const at = pair.indexOf("=");
			if (/max-age=0/i.test(line)) jar.delete(pair.slice(0, at));
			else jar.set(pair.slice(0, at), pair.slice(at + 1));
		}
		return response;
	}
	/** Starts at Google and comes back: where the browser lands. */
	async function google(path: string, body: object) {
		const start = await send(path, body);
		expect(start.status).toBe(200);
		const sent = new URL(((await start.json()) as { url: string }).url);
		const back = await send(`/callback/google?code=abc&state=${sent.searchParams.get("state")}`);
		return new URL(back.headers.get("location") ?? "", BASE);
	}
	return {
		send,
		google,
		json: async (path: string, body?: object) => (await send(path, body)).json(),
		withGoogle: () =>
			google("/sign-in/social", {
				provider: "google",
				callbackURL: "/dashboard",
				errorCallbackURL: "/sign-in?next=%2Fsettings%2Fcli",
			}),
	};
}

async function passwordAccount(email: string) {
	const signedUp = await browser().send("/sign-up/email", {
		email,
		password,
		name: "Ada",
		legalAcceptedVersion: authOptions().legalVersion,
	});
	expect(signedUp.status).toBe(200);
	const [row] = await db.select().from(schema.user).where(eq(schema.user.email, email));
	const id = row?.id ?? "";
	return async () =>
		(await db.select().from(schema.account).where(eq(schema.account.userId, id)))
			.map((account) => account.providerId)
			.sort();
}

describe("connecting Google to a password account", () => {
	it("is wired so that nothing loosens the rules", () => {
		expect(signInMethodsWiringProblems(auth)).toEqual([]);
	});

	it("refuses an unverified account, asks for the password once, then connects", async () => {
		const email = "ada@example.com";
		const methods = await passwordAccount(email);
		stubGoogle(email);

		const mine = browser();
		const refused = await mine.withGoogle();
		expect(refused.pathname).toBe("/sign-in");
		expect(refused.searchParams.get("error")).toBe("account_not_linked");
		expect(refused.searchParams.get("next")).toBe("/settings/cli");
		expect(await methods()).toEqual(["credential"]);
		expect(await mine.json("/sign-in-methods/pending")).toEqual({
			provider: "google",
			hasPassword: true,
		});
		// Only the browser that signed in with Google is asked.
		expect(await browser().json("/sign-in-methods/pending")).toMatchObject({ provider: null });

		expect((await mine.send("/sign-in/email", { email, password })).status).toBe(200);
		expect(await mine.json("/sign-in-methods/pending/finish", {})).toEqual({ provider: "google" });
		const done = await mine.google("/link-social", {
			provider: "google",
			callbackURL: "/dashboard",
			errorCallbackURL: "/settings/profile",
		});
		expect(done.pathname).toBe("/dashboard");
		expect(await methods()).toEqual(["credential", "google"]);

		expect(await mine.json("/sign-in-methods")).toMatchObject({
			hasPassword: true,
			providers: [{ id: "google", connected: true, removable: true }],
		});
		expect(await mine.json("/sign-in-methods/disconnect", { provider: "google" })).toEqual({
			status: true,
		});
		expect(await methods()).toEqual(["credential"]);
	});

	it("never connects, or offers to, when Google hasn't verified the address", async () => {
		const email = "alan@example.com";
		const methods = await passwordAccount(email);
		stubGoogle(email, false);

		const mine = browser();
		expect((await mine.withGoogle()).searchParams.get("error")).toBe("account_not_linked");
		expect(await mine.json("/sign-in-methods/pending")).toMatchObject({ provider: null });
		expect(await methods()).toEqual(["credential"]);
	});

	it("refuses to disconnect Google when it is the only way in", async () => {
		const mine = browser();
		stubGoogle("grace@example.com");
		const made = await mine.google("/sign-in/social", {
			provider: "google",
			callbackURL: "/dashboard",
			requestSignUp: true,
			additionalData: { legalAcceptedVersion: authOptions().legalVersion },
		});
		expect(made.pathname).toBe("/dashboard");
		expect(await mine.json("/sign-in-methods/disconnect", { provider: "google" })).toMatchObject({
			code: "LAST_SIGN_IN_METHOD",
		});
	});
});
