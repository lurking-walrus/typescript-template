import { createHmac } from "node:crypto";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import type { db as appDb } from "@/db";
import * as schema from "@/db/schema";
import { createTestDb, type TestDb } from "@/db/test-db";
import { hardenedAuthOptions } from "./hardening";
import {
	authenticatorLabel,
	isSocialSignInPath,
	staleSignInRefusal,
	twoFactorRedirectFor,
} from "./two-factor";
import { needsTwoFactorSetup, twoFactorIsOn } from "./two-factor-policy";

/**
 * Two-factor sign-in on a real better-auth instance over PGlite, built from the same
 * hardening options as auth.ts (typescript-template#161, ADR-0030).
 */

const LEGAL = "2026-01-01";
const BASE = "http://localhost:3000";
const PASSWORD = "correct horse battery staple 9";
let ip = 0;

function build(db: TestDb, requireTwoFactor = true) {
	const hardening = hardenedAuthOptions({
		database: db as unknown as typeof appDb,
		legalVersion: LEGAL,
		signupEnabled: true,
		social: {},
		appUrl: BASE,
		requireTwoFactor,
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
			additionalFields: {
				legalAcceptedVersion: { type: "string", required: false, input: true },
				legalAcceptedAt: { type: "date", required: false, input: true },
			},
		},
		emailAndPassword: { enabled: true },
		databaseHooks: hardening.databaseHooks,
		rateLimit: hardening.rateLimit,
		plugins: hardening.plugins,
	});
}
type Auth = ReturnType<typeof build>;

/** A tiny cookie jar: what the browser would send back. */
class Jar {
	private cookies = new Map<string, string>();
	take(response: Response) {
		for (const line of response.headers.getSetCookie()) {
			const pair = line.split(";")[0] ?? "";
			const at = pair.indexOf("=");
			const name = pair.slice(0, at).trim();
			const value = pair.slice(at + 1);
			if (/max-age=0/i.test(line) || value === "") this.cookies.delete(name);
			else this.cookies.set(name, value);
		}
	}
	header() {
		return [...this.cookies].map(([k, v]) => `${k}=${v}`).join("; ");
	}
	has(fragment: string) {
		return [...this.cookies.keys()].some((k) => k.includes(fragment));
	}
}

async function post(auth: Auth, path: string, body: object, jar: Jar) {
	const response = await auth.handler(
		new Request(`${BASE}/api/auth${path}`, {
			method: "POST",
			headers: {
				"content-type": "application/json",
				origin: BASE,
				cookie: jar.header(),
				"x-forwarded-for": `10.1.0.${++ip % 250}`,
			},
			body: JSON.stringify(body),
		}),
	);
	jar.take(response);
	return response;
}

/** RFC 6238 TOTP (SHA-1, 6 digits, 30 s), as an authenticator app computes it. */
function totp(base32: string, at = Date.now()): string {
	const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
	let bits = "";
	for (const ch of base32.replace(/=+$/, "").toUpperCase()) {
		bits += alphabet.indexOf(ch).toString(2).padStart(5, "0");
	}
	const key = Buffer.from(bits.match(/.{8}/g)?.map((b) => Number.parseInt(b, 2)) ?? []);
	const counter = Buffer.alloc(8);
	counter.writeBigUInt64BE(BigInt(Math.floor(at / 30_000)));
	const mac = createHmac("sha1", key).update(counter).digest();
	const offset = (mac.at(-1) ?? 0) & 0xf;
	const code = (mac.readUInt32BE(offset) & 0x7fffffff) % 1_000_000;
	return code.toString().padStart(6, "0");
}

const secretOf = (uri: string) => new URL(uri).searchParams.get("secret") ?? "";

async function signUpAndEnrol(auth: Auth, db: TestDb, email: string) {
	const jar = new Jar();
	const signedUp = await post(
		auth,
		"/sign-up/email",
		{ email, password: PASSWORD, name: "Someone", legalAcceptedVersion: LEGAL },
		jar,
	);
	expect(signedUp.status).toBe(200);
	const enabled = await post(auth, "/two-factor/enable", { password: PASSWORD }, jar);
	expect(enabled.status).toBe(200);
	const { totpURI, backupCodes } = (await enabled.json()) as {
		totpURI: string;
		backupCodes: string[];
	};
	const [before] = await db.select().from(schema.user).where(eq(schema.user.email, email));
	expect(before?.twoFactorEnabled).toBe(false); // nothing changes until a code is accepted
	const verified = await post(
		auth,
		"/two-factor/verify-totp",
		{ code: totp(secretOf(totpURI)) },
		jar,
	);
	expect(verified.status).toBe(200);
	return { jar, secret: secretOf(totpURI), backupCodes };
}

describe("two-factor sign-in (typescript-template#161, ADR-0030)", () => {
	let db: TestDb;
	beforeEach(async () => {
		db = await createTestDb();
	});

	it("turns on only after a code from the app is accepted, and stores secrets encrypted", async () => {
		const auth = build(db);
		const { secret, backupCodes } = await signUpAndEnrol(auth, db, "a@example.com");
		const [u] = await db.select().from(schema.user).where(eq(schema.user.email, "a@example.com"));
		expect(u?.twoFactorEnabled).toBe(true);
		const [row] = await db
			.select()
			.from(schema.twoFactor)
			.where(eq(schema.twoFactor.userId, u?.id ?? ""));
		expect(row?.secret).not.toContain(secret);
		expect(backupCodes).toHaveLength(10);
		expect(row?.backupCodes).not.toContain(backupCodes[0]);
	});

	it("answers a password sign-in with a challenge, no session, until the code", async () => {
		const auth = build(db);
		const { secret } = await signUpAndEnrol(auth, db, "b@example.com");
		const jar = new Jar();
		const signIn = await post(
			auth,
			"/sign-in/email",
			{ email: "b@example.com", password: PASSWORD },
			jar,
		);
		expect(signIn.status).toBe(200);
		expect(await signIn.json()).toMatchObject({ twoFactorRedirect: true });
		expect(jar.has("session_token")).toBe(false);
		expect(jar.has("two_factor")).toBe(true);

		const wrong = await post(auth, "/two-factor/verify-totp", { code: "000000" }, jar);
		expect(wrong.status).toBe(401);
		const done = await post(auth, "/two-factor/verify-totp", { code: totp(secret) }, jar);
		expect(done.status).toBe(200);
		expect(jar.has("session_token")).toBe(true);
	});

	it("accepts a backup code once", async () => {
		const auth = build(db);
		const { backupCodes } = await signUpAndEnrol(auth, db, "c@example.com");
		const signInWith = async () => {
			const jar = new Jar();
			await post(auth, "/sign-in/email", { email: "c@example.com", password: PASSWORD }, jar);
			return post(auth, "/two-factor/verify-backup-code", { code: backupCodes[0] }, jar);
		};
		expect((await signInWith()).status).toBe(200);
		expect((await signInWith()).status).toBe(401);
	});

	it("refuses trusted devices", async () => {
		const auth = build(db);
		const { secret } = await signUpAndEnrol(auth, db, "d@example.com");
		const jar = new Jar();
		await post(auth, "/sign-in/email", { email: "d@example.com", password: PASSWORD }, jar);
		const refused = await post(
			auth,
			"/two-factor/verify-totp",
			{ code: totp(secret), trustDevice: true },
			jar,
		);
		expect(refused.status).toBe(400);
		expect(jar.has("session_token")).toBe(false);
		expect(jar.has("trust_device")).toBe(false);
	});

	it("offers no emailed codes", async () => {
		const auth = build(db);
		await signUpAndEnrol(auth, db, "e@example.com");
		const jar = new Jar();
		await post(auth, "/sign-in/email", { email: "e@example.com", password: PASSWORD }, jar);
		expect((await post(auth, "/two-factor/send-otp", {}, jar)).status).toBe(400);
		expect((await post(auth, "/two-factor/verify-otp", { code: "123456" }, jar)).status).toBe(400);
	});

	it("won't re-enrol while on, or turn off while required", async () => {
		const auth = build(db);
		const { jar } = await signUpAndEnrol(auth, db, "f@example.com");
		const again = await post(auth, "/two-factor/enable", { password: PASSWORD }, jar);
		expect(again.status).toBe(400);
		expect(await again.text()).toContain("already on");
		const off = await post(auth, "/two-factor/disable", { password: PASSWORD }, jar);
		expect(off.status).toBe(400);
	});

	it("can be turned off when it is optional", async () => {
		const auth = build(db, false);
		const { jar } = await signUpAndEnrol(auth, db, "g@example.com");
		const off = await post(auth, "/two-factor/disable", { password: PASSWORD }, jar);
		expect(off.status).toBe(200);
		const [u] = await db.select().from(schema.user).where(eq(schema.user.email, "g@example.com"));
		expect(u?.twoFactorEnabled).toBe(false);
	});

	it("still asks an account with a password for it", async () => {
		const auth = build(db);
		const jar = new Jar();
		await post(
			auth,
			"/sign-up/email",
			{ email: "h@example.com", password: PASSWORD, name: "H", legalAcceptedVersion: LEGAL },
			jar,
		);
		expect((await post(auth, "/two-factor/enable", {}, jar)).status).toBe(400);
	});
});

describe("who still has to set up two-factor", () => {
	it("is everyone without it, while it is required", () => {
		expect(needsTwoFactorSetup({ twoFactorEnabled: false }, true)).toBe(true);
		expect(needsTwoFactorSetup({}, true)).toBe(true);
		expect(needsTwoFactorSetup({ twoFactorEnabled: true }, true)).toBe(false);
	});
	it("is no one when it is optional, or signed out", () => {
		expect(needsTwoFactorSetup({ twoFactorEnabled: false }, false)).toBe(false);
		expect(needsTwoFactorSetup(null, true)).toBe(false);
	});
	it("reads only a real true", () => {
		expect(twoFactorIsOn({ twoFactorEnabled: "true" })).toBe(false);
		expect(twoFactorIsOn(undefined)).toBe(false);
	});
});

describe("after Google or Apple", () => {
	it("sends the challenge to the code page with a same-origin next", () => {
		expect(twoFactorRedirectFor(`${BASE}/settings/cli?x=1`, BASE)).toBe(
			`/two-factor?next=${encodeURIComponent("/settings/cli?x=1")}`,
		);
		expect(twoFactorRedirectFor("https://evil.example/", BASE)).toBe(
			`/two-factor?next=${encodeURIComponent("/dashboard")}`,
		);
		expect(twoFactorRedirectFor(null, BASE)).toBe(
			`/two-factor?next=${encodeURIComponent("/dashboard")}`,
		);
	});
	it("covers both callbacks and the id-token sign-in", () => {
		expect(isSocialSignInPath("/callback/:id")).toBe(true);
		expect(isSocialSignInPath("/oauth2/callback/:providerId")).toBe(true);
		expect(isSocialSignInPath("/sign-in/social")).toBe(true);
		expect(isSocialSignInPath("/sign-in/email")).toBe(false);
	});
});

describe("authenticatorLabel", () => {
	it("is the app's host, or a generic label without a URL", () => {
		expect(authenticatorLabel("https://app.example.com/")).toBe("app.example.com");
		expect(authenticatorLabel(undefined)).toBe("App");
		expect(authenticatorLabel("not a url")).toBe("App");
	});
});

describe("changing two-factor without a password", () => {
	const now = Date.UTC(2026, 11, 21, 12, 0, 0);
	const minutesAgo = (m: number) => new Date(now - m * 60_000);
	it("needs a sign-in from the last 5 minutes", () => {
		expect(staleSignInRefusal("/two-factor/enable", {}, minutesAgo(4), now)).toBeNull();
		expect(staleSignInRefusal("/two-factor/enable", {}, minutesAgo(6), now)).toContain(
			"sign in again",
		);
		expect(
			staleSignInRefusal("/two-factor/generate-backup-codes", {}, minutesAgo(30), now),
		).not.toBeNull();
		expect(
			staleSignInRefusal("/two-factor/disable", { password: "" }, minutesAgo(30), now),
		).not.toBeNull();
	});
	it("leaves a typed password, and other routes, to better-auth", () => {
		expect(
			staleSignInRefusal("/two-factor/enable", { password: "x" }, minutesAgo(60), now),
		).toBeNull();
		expect(staleSignInRefusal("/two-factor/verify-totp", {}, minutesAgo(60), now)).toBeNull();
	});
});
