import { createHmac } from "node:crypto";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { eq } from "drizzle-orm";
import { getTableConfig } from "drizzle-orm/pg-core";
import { describe, expect, it } from "vitest";
import type { db as appDb } from "@/db";
import * as schema from "@/db/schema";
import { setupTestDb, type TestDb } from "@/db/test-db";
import {
	type AccountDeletionOptions,
	accountDeletion,
	totpKey,
	verifyTotp,
} from "./account-deletion";
import {
	deletionRequestRefusal,
	REAUTH_FRESH_SECONDS,
	sessionIsFresh,
} from "./account-deletion-rules";
import {
	allTables,
	cascadesFromUser,
	directUserColumn,
	EXPLICITLY_PURGED,
	NOT_USER_DATA,
	purgeAccountRows,
	tableName,
} from "./account-purge";
import { hardenedAuthOptions } from "./hardening";
import { FRESH_SIGN_IN_SECONDS } from "./two-factor";
import { USER_ADDITIONAL_FIELDS } from "./user-fields";

/**
 * Account deletion (ADR-0031) on a real better-auth instance over PGlite with every migration
 * applied, using the shipped plugin and the shipped purge. Two promises are pinned:
 *  1. Deleting one account removes every row that names it, in every table, and nothing of
 *     another account's.
 *  2. A table added later can't quietly survive a deletion: the coverage block fails until it
 *     cascades from `user` or is named in account-purge.ts with a reason.
 */

const LEGAL = "2026-01-01";
const BASE = "http://localhost:3000";
const PASSWORD = "correct horse battery staple 9";
let ip = 0;

function build(db: TestDb, options?: AccountDeletionOptions) {
	const hardening = hardenedAuthOptions({
		database: db as unknown as typeof appDb,
		legalVersion: LEGAL,
		signupEnabled: true,
		social: {},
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
		user: { additionalFields: USER_ADDITIONAL_FIELDS },
		emailAndPassword: { enabled: true },
		databaseHooks: hardening.databaseHooks,
		rateLimit: hardening.rateLimit,
		plugins: [
			...hardening.plugins,
			accountDeletion(
				options ?? {
					deleteAccountData: (account) => purgeAccountRows(db as unknown as typeof appDb, account),
				},
			),
		],
	});
}
type Auth = ReturnType<typeof build>;

class Jar {
	private cookies = new Map<string, string>();
	take(response: Response) {
		for (const line of response.headers.getSetCookie()) {
			const pair = line.split(";")[0] ?? "";
			const at = pair.indexOf("=");
			const value = pair.slice(at + 1);
			if (/max-age=0/i.test(line) || value === "") this.cookies.delete(pair.slice(0, at).trim());
			else this.cookies.set(pair.slice(0, at).trim(), value);
		}
	}
	header() {
		return [...this.cookies].map(([k, v]) => `${k}=${v}`).join("; ");
	}
}

async function post(
	auth: Auth,
	path: string,
	body: object,
	jar: Jar,
	extraHeaders: Record<string, string> = {},
) {
	const response = await auth.handler(
		new Request(`${BASE}/api/auth${path}`, {
			method: "POST",
			headers: {
				"content-type": "application/json",
				origin: BASE,
				cookie: jar.header(),
				"x-forwarded-for": `10.2.0.${++ip % 250}`,
				...extraHeaders,
			},
			body: JSON.stringify(body),
		}),
	);
	jar.take(response);
	return response;
}

/** RFC 6238 TOTP, as an authenticator app computes it from the setup link's base32 secret. */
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
	return ((mac.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).toString().padStart(6, "0");
}

type Person = { id: string; email: string; jar: Jar };

async function signUp(auth: Auth, db: TestDb, email: string): Promise<Person> {
	const jar = new Jar();
	const r = await post(
		auth,
		"/sign-up/email",
		{ email, password: PASSWORD, name: "Someone", legalAcceptedVersion: LEGAL },
		jar,
	);
	expect(r.status).toBe(200);
	const [u] = await db.select().from(schema.user).where(eq(schema.user.email, email));
	if (!u) throw new Error("no user");
	await seedRows(db, u.id, email);
	return { id: u.id, email, jar };
}

async function enrol(auth: Auth, person: Person) {
	const enabled = await post(auth, "/two-factor/enable", { password: PASSWORD }, person.jar);
	const { totpURI, backupCodes } = (await enabled.json()) as {
		totpURI: string;
		backupCodes: string[];
	};
	const secret = new URL(totpURI).searchParams.get("secret") ?? "";
	expect(
		(await post(auth, "/two-factor/verify-totp", { code: totp(secret) }, person.jar)).status,
	).toBe(200);
	return { secret, backupCodes };
}

/** One row of every kind an account can leave behind, so the purge has something to find. */
async function seedRows(db: TestDb, userId: string, email: string) {
	const later = new Date(Date.now() + 3_600_000);
	await db.insert(schema.verification).values({
		id: crypto.randomUUID(),
		identifier: `reset-password:${crypto.randomUUID()}`,
		value: userId,
		expiresAt: later,
	});
	await db.insert(schema.signupInvite).values({
		codeHash: crypto.randomUUID(),
		email,
		expiresAt: later,
	});
	await db.insert(schema.supportRequest).values({
		name: "Someone",
		email,
		category: "other",
		message: "Hello",
		ipHash: "x",
	});
	await db.insert(schema.customer).values({ userId, stripeCustomerId: `cus_${userId}` });
	await db.insert(schema.subscription).values({
		id: `sub_${userId}`,
		userId,
		stripeCustomerId: `cus_${userId}`,
		status: "active",
	});
	// cli:begin
	await db.insert(schema.cliAuthCode).values({
		codeHash: crypto.randomUUID(),
		userId,
		codeChallenge: "c",
		redirectUri: "http://127.0.0.1:1/callback",
		deviceName: "laptop",
		expiresAt: later,
	});
	await db.insert(schema.cliSession).values({
		userId,
		deviceName: "laptop",
		accessTokenHash: crypto.randomUUID(),
		accessExpiresAt: later,
		refreshTokenHash: crypto.randomUUID(),
		refreshExpiresAt: later,
	});
	// cli:end
}

/** Rows in every table that mention the person's id or email, table by table. */
async function rowsNaming(db: TestDb, person: { id: string; email: string }) {
	const out: Record<string, number> = {};
	for (const table of allTables()) {
		const rows = (await db.select().from(table)) as unknown[];
		out[tableName(table)] = rows.filter((row) => {
			const text = JSON.stringify(row).toLowerCase();
			return text.includes(person.id.toLowerCase()) || text.includes(person.email.toLowerCase());
		}).length;
	}
	return out;
}

const total = (counts: Record<string, number>) => Object.values(counts).reduce((a, b) => a + b, 0);

describe("every table is accounted for (schema coverage)", () => {
	it("each table cascades from user, is purged explicitly, or holds no one's data", () => {
		const unaccounted = allTables()
			.filter(
				(t) =>
					!(
						cascadesFromUser(t) ||
						tableName(t) in EXPLICITLY_PURGED ||
						tableName(t) in NOT_USER_DATA
					),
			)
			.map(tableName);
		expect(
			unaccounted,
			"a table that neither cascades from user nor is named in account-purge.ts would survive an account deletion",
		).toEqual([]);
	});

	it("every foreign key to user is ON DELETE CASCADE (anything else blocks or orphans a deletion)", () => {
		const notCascade = allTables()
			.filter((t) => {
				const fk = directUserColumn(t);
				return fk && fk.onDelete !== "cascade";
			})
			.map(tableName);
		expect(notCascade).toEqual([]);
	});

	it("a user_id column with no foreign key is purged explicitly", () => {
		const loose = allTables()
			.filter((t) => !directUserColumn(t))
			.filter((t) => getTableConfig(t).columns.some((c) => /(^|_)user_id$/.test(c.name)))
			.map(tableName);
		for (const name of loose) expect(EXPLICITLY_PURGED, name).toHaveProperty(name);
	});

	it("no table is named twice", () => {
		for (const name of Object.keys(EXPLICITLY_PURGED))
			expect(NOT_USER_DATA).not.toHaveProperty(name);
	});
});

describe("the rules", () => {
	it("asks for DELETE, then the password or a fresh sign-in, then the code", () => {
		const facts = { hasPassword: true, twoFactorEnabled: true, sessionAgeMs: 0 };
		expect(deletionRequestRefusal({ confirm: "delete" }, facts)?.code).toBe(
			"CONFIRMATION_REQUIRED",
		);
		expect(deletionRequestRefusal({ confirm: "DELETE" }, facts)?.code).toBe("PASSWORD_REQUIRED");
		expect(deletionRequestRefusal({ confirm: "DELETE", password: "x" }, facts)?.code).toBe(
			"TWO_FACTOR_CODE_REQUIRED",
		);
		expect(
			deletionRequestRefusal({ confirm: "DELETE", password: "x", code: "1" }, facts),
		).toBeNull();
		const passwordless = { hasPassword: false, twoFactorEnabled: false, sessionAgeMs: 10 * 60_000 };
		expect(deletionRequestRefusal({ confirm: "DELETE" }, passwordless)?.code).toBe(
			"REAUTH_REQUIRED",
		);
		expect(
			deletionRequestRefusal({ confirm: "DELETE" }, { ...passwordless, sessionAgeMs: 1000 }),
		).toBeNull();
	});

	it("uses the same freshness window as changing two-factor", () => {
		expect(REAUTH_FRESH_SECONDS).toBe(FRESH_SIGN_IN_SECONDS);
		expect(sessionIsFresh(REAUTH_FRESH_SECONDS * 1000)).toBe(true);
		expect(sessionIsFresh(REAUTH_FRESH_SECONDS * 1000 + 1)).toBe(false);
		expect(sessionIsFresh(-1)).toBe(false);
	});

	it("checks a code the way the plugin does", () => {
		const key = totpKey("plain-secret");
		const now = Date.now();
		const mac = (step: number) => {
			const counter = Buffer.alloc(8);
			counter.writeBigUInt64BE(BigInt(step));
			const h = createHmac("sha1", key).update(counter).digest();
			const o = (h.at(-1) ?? 0) & 0xf;
			return ((h.readUInt32BE(o) & 0x7fffffff) % 1_000_000).toString().padStart(6, "0");
		};
		const step = Math.floor(now / 30_000);
		expect(verifyTotp(key, mac(step), now)).toBe(true);
		expect(verifyTotp(key, mac(step - 1), now)).toBe(true);
		expect(verifyTotp(key, mac(step - 3), now)).toBe(false);
		expect(verifyTotp(key, "12345", now)).toBe(false);
		expect(totpKey("base32:MFRGG===")).toEqual(Buffer.from("abc"));
	});
});

describe("deleting an account (ADR-0031)", () => {
	let db: TestDb;
	setupTestDb(
		(created) => {
			db = created;
		},
		{ each: true },
	);

	it("removes every row naming the account and nothing of anyone else's", async () => {
		const auth = build(db);
		const a = await signUp(auth, db, "a@example.com");
		const b = await signUp(auth, db, "b@example.com");
		const before = await rowsNaming(db, b);
		// user, session, account, verification, invite, support message, customer, subscription (and CLI rows).
		expect(total(await rowsNaming(db, a))).toBeGreaterThanOrEqual(8);

		const r = await post(auth, "/account/delete", { confirm: "DELETE", password: PASSWORD }, a.jar);
		expect(r.status).toBe(200);
		expect(await r.json()).toEqual({ deleted: true });

		const left = await rowsNaming(db, a);
		expect(Object.entries(left).filter(([, n]) => n > 0)).toEqual([]);
		expect(await rowsNaming(db, b)).toEqual(before);
		// The cookie is cleared and the old session no longer works.
		const again = await post(
			auth,
			"/account/delete",
			{ confirm: "DELETE", password: PASSWORD },
			a.jar,
		);
		expect(again.status).toBe(401);
	});

	it("refuses without DELETE, with the wrong password, and with a sign-in token, deleting nothing", async () => {
		const auth = build(db);
		const a = await signUp(auth, db, "a@example.com");
		const before = await rowsNaming(db, a);
		const cases: [object, Record<string, string>, number][] = [
			[{ confirm: "delete", password: PASSWORD }, {}, 400],
			[{ confirm: "DELETE" }, {}, 400],
			[{ confirm: "DELETE", password: "wrong password entirely" }, {}, 403],
			[{ confirm: "DELETE", password: PASSWORD }, { authorization: "Bearer cli_token" }, 403],
		];
		for (const [body, headers, status] of cases) {
			expect((await post(auth, "/account/delete", body, a.jar, headers)).status).toBe(status);
		}
		expect(await rowsNaming(db, a)).toEqual(before);
	});

	it("needs the second factor when it is on, and takes a backup code", async () => {
		const auth = build(db);
		const a = await signUp(auth, db, "a@example.com");
		const { secret } = await enrol(auth, a);
		const b = await signUp(auth, db, "b@example.com");
		const { backupCodes } = await enrol(auth, b);

		const body = { confirm: "DELETE", password: PASSWORD };
		expect((await post(auth, "/account/delete", body, a.jar)).status).toBe(400);
		expect((await post(auth, "/account/delete", { ...body, code: "000000" }, a.jar)).status).toBe(
			403,
		);
		expect(total(await rowsNaming(db, a))).toBeGreaterThan(0);
		expect(
			(await post(auth, "/account/delete", { ...body, code: totp(secret) }, a.jar)).status,
		).toBe(200);
		expect(total(await rowsNaming(db, a))).toBe(0);

		expect(
			(await post(auth, "/account/delete", { ...body, code: backupCodes[0] ?? "" }, b.jar)).status,
		).toBe(200);
		expect(total(await rowsNaming(db, b))).toBe(0);
	});

	it("without a password, needs a sign-in from the last 5 minutes", async () => {
		const auth = build(db);
		const a = await signUp(auth, db, "a@example.com");
		// As if the account had only ever signed in with Google or Apple.
		await db.delete(schema.account).where(eq(schema.account.userId, a.id));
		await db
			.update(schema.session)
			.set({ createdAt: new Date(Date.now() - 10 * 60_000) })
			.where(eq(schema.session.userId, a.id));
		const stale = await post(auth, "/account/delete", { confirm: "DELETE" }, a.jar);
		expect(stale.status).toBe(400);
		expect(((await stale.json()) as { code: string }).code).toBe("REAUTH_REQUIRED");

		await db
			.update(schema.session)
			.set({ createdAt: new Date() })
			.where(eq(schema.session.userId, a.id));
		expect((await post(auth, "/account/delete", { confirm: "DELETE" }, a.jar)).status).toBe(200);
		expect(total(await rowsNaming(db, a))).toBe(0);
	});

	it("keeps everything when the app's cleanup fails (billing couldn't be cancelled)", async () => {
		const auth = build(db, {
			deleteAccountData: async () => {
				throw new Error("stripe is down");
			},
		});
		const a = await signUp(auth, db, "a@example.com");
		const before = await rowsNaming(db, a);
		const r = await post(auth, "/account/delete", { confirm: "DELETE", password: PASSWORD }, a.jar);
		expect(r.status).toBe(503);
		expect(await rowsNaming(db, a)).toEqual(before);
	});

	it("never lets anyone set their own role", async () => {
		const auth = build(db);
		const jar = new Jar();
		const signedUp = await post(
			auth,
			"/sign-up/email",
			{
				email: "c@example.com",
				password: PASSWORD,
				name: "Someone",
				legalAcceptedVersion: LEGAL,
				role: "admin",
			},
			jar,
		);
		const roleOfC = async () =>
			(await db.select().from(schema.user).where(eq(schema.user.email, "c@example.com")))[0]?.role;
		// better-auth drops a field the client may not set; the account is an ordinary user.
		expect(signedUp.status).toBe(200);
		expect(await roleOfC()).toBe("user");

		const plain = new Jar();
		await post(
			auth,
			"/sign-up/email",
			{ email: "d@example.com", password: PASSWORD, name: "Someone", legalAcceptedVersion: LEGAL },
			plain,
		);
		const update = await post(auth, "/update-user", { role: "admin" }, plain);
		expect(update.status).toBe(400);
		const [d] = await db.select().from(schema.user).where(eq(schema.user.email, "d@example.com"));
		expect(d?.role).toBe("user");
	});
});
