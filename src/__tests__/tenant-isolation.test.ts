import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { requestFor } from "@kornorg/operations/testing";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import * as schema from "@/db/schema";
import { createTestDb, insertUser, type TestDb } from "@/db/test-db";
import { allTables, tableName } from "@/lib/auth/account-purge";
import { registry } from "@/operations/registry";
import {
	ACTION_SPECS,
	type Account,
	type CallInit,
	type Harness,
	OPERATION_SPECS,
	ROUTE_SPECS,
	SEEDERS,
	type Spec,
} from "./tenant-isolation.specs";

/**
 * Cross-account isolation (ADR-0031). Scoping is a hand-written `WHERE user_id = ?` in every
 * query, with no row-level security behind it, so this is the systematic check. It discovers
 * every route handler under src/app, every server action and every operation in the registry,
 * and calls each one as the
 * ATTACKER with the VICTIM's ids where an id fits (tenant-isolation.specs.ts says how). For
 * each call it asserts that
 *   1. none of the victim's rows changed, and no new row names the victim, and
 *   2. the answer contains none of the victim's ids or email.
 * A new route or action without an entry in the specs fails the suite until someone decides
 * how to exercise it, or writes down why it is public.
 */

const state = vi.hoisted(() => ({
	db: undefined as unknown as TestDb,
	signedIn: null as null | { id: string; email: string },
	stripeCalls: [] as { method: string; customer?: string }[],
}));

vi.mock("@/db", () => ({
	get db() {
		return state.db;
	},
}));

vi.mock("@/env", () => ({
	env: {
		NODE_ENV: "test",
		REQUIRE_TWO_FACTOR: false,
		NEXT_PUBLIC_APP_URL: "http://localhost:3000",
		NEXT_PUBLIC_STRIPE_PRICE_ID: "price_test",
		STRIPE_SECRET_KEY: "sk_test_isolation",
	},
}));

function currentSession() {
	if (!state.signedIn) return null;
	const now = new Date();
	return {
		user: {
			...state.signedIn,
			name: "Signed in",
			emailVerified: true,
			image: null,
			role: "user",
			twoFactorEnabled: false,
			createdAt: now,
			updatedAt: now,
		},
		session: {
			id: `session-${state.signedIn.id}`,
			userId: state.signedIn.id,
			token: "t",
			expiresAt: new Date(Date.now() + 3_600_000),
			createdAt: now,
			updatedAt: now,
		},
	};
}

vi.mock("@/lib/auth", () => ({
	auth: {
		api: { getSession: async () => currentSession() },
		handler: async () => Response.json({ error: "not exercised here" }, { status: 501 }),
	},
	twoFactorRequired: false,
}));

vi.mock("@/lib/auth/session", () => ({
	getSession: async () => currentSession(),
	requireUser: async () => {
		const s = currentSession();
		if (!s) throw new Error("NEXT_REDIRECT /sign-in");
		return s.user;
	},
}));

// The real billing package over a Stripe that records which customer each call names.
vi.mock("@/lib/billing", async (original) => {
	const { makeBilling } = await original<typeof import("@/lib/billing")>();
	const stripe = {
		customers: {
			create: async () => {
				state.stripeCalls.push({ method: "customers.create" });
				return { id: `cus_new_${crypto.randomUUID()}` };
			},
			retrieve: async (id: string) => ({ id }),
		},
		subscriptions: { list: async () => ({ data: [] }) },
		checkout: {
			sessions: {
				create: async ({ customer }: { customer: string }) => {
					state.stripeCalls.push({ method: "checkout.sessions.create", customer });
					return { id: "cs_test", created: 1, url: "https://checkout.stripe.test/session" };
				},
				list: async () => ({ data: [] }),
			},
		},
		billingPortal: {
			sessions: {
				create: async ({ customer }: { customer: string }) => {
					state.stripeCalls.push({ method: "billingPortal.sessions.create", customer });
					return { url: "https://billing.stripe.test/session" };
				},
			},
		},
	} as unknown as import("stripe").default;
	// Made on first use: each test has its own database.
	let made: { db: unknown; billing: ReturnType<typeof makeBilling> } | undefined;
	return {
		makeBilling,
		get billing() {
			const db = state.db as unknown as NonNullable<Parameters<typeof makeBilling>[0]>["db"];
			if (!made || made.db !== db) made = { db, billing: makeBilling({ db, stripe }) };
			return made.billing;
		},
	};
});

vi.mock("@/lib/email", () => ({
	sendEmail: async () => {},
	mailer: { sendEmail: async () => ({ status: "sent" }) },
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));
vi.mock("next/headers", () => ({
	headers: async () => new Headers({ host: "localhost:3000" }),
	cookies: async () => ({ get: () => undefined, getAll: () => [] }),
}));

const ROOT = process.cwd();
const APP = join(ROOT, "src", "app");
const METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"];

function walk(dir: string): string[] {
	return readdirSync(dir).flatMap((name) => {
		const path = join(dir, name);
		return statSync(path).isDirectory() ? walk(path) : [path];
	});
}

/** "METHOD /path" for every exported handler of every route.ts, route groups dropped. */
function discoverRoutes(): Map<string, string> {
	const found = new Map<string, string>();
	for (const file of walk(APP).filter((f) => f.endsWith(`${sep}route.ts`))) {
		const segments = relative(APP, file).split(sep).slice(0, -1);
		const path = `/${segments.filter((s) => !/^\(.*\)$/.test(s)).join("/")}`;
		const source = readFileSync(file, "utf8");
		// `export const GET =`, `export async function GET`, or `export const { GET, POST } =`.
		const destructured = [...source.matchAll(/export\s+const\s*\{([^}]*)\}\s*=/g)].flatMap((m) =>
			(m[1] ?? "").split(",").map((name) => name.trim()),
		);
		for (const method of METHODS) {
			const exported =
				destructured.includes(method) ||
				new RegExp(String.raw`export\s+(?:const|(?:async\s+)?function)\s+${method}\b`).test(source);
			if (exported) found.set(`${method} ${path}`, file);
		}
	}
	return found;
}

/** "file#name" for every export of every "use server" module. */
function discoverActions(): Map<string, string> {
	const found = new Map<string, string>();
	const files = walk(join(ROOT, "src")).filter(
		(f) => /\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f),
	);
	for (const file of files) {
		const source = readFileSync(file, "utf8");
		if (!/^\s*["']use server["'];?/.test(source)) continue;
		for (const m of source.matchAll(/export\s+(?:const|(?:async\s+)?function)\s+(\w+)/g)) {
			found.set(`${relative(ROOT, file).split(sep).join("/")}#${m[1]}`, file);
		}
	}
	return found;
}

const routes = discoverRoutes();
const actions = discoverActions();

describe("every entry point is in tenant-isolation.specs.ts", () => {
	it("every route handler has a spec, and every spec names a route that exists", () => {
		expect([...routes.keys()].filter((k) => !(k in ROUTE_SPECS))).toEqual([]);
		expect(Object.keys(ROUTE_SPECS).filter((k) => !routes.has(k))).toEqual([]);
	});

	it("every server action has a spec, and every spec names an action that exists", () => {
		expect([...actions.keys()].filter((k) => !(k in ACTION_SPECS))).toEqual([]);
		expect(Object.keys(ACTION_SPECS).filter((k) => !actions.has(k))).toEqual([]);
	});

	it("every operation has a spec, and every spec names an operation that exists", () => {
		const names = registry.operations.map((o) => o.name);
		expect(names.filter((n) => !(n in OPERATION_SPECS))).toEqual([]);
		expect(Object.keys(OPERATION_SPECS).filter((n) => !names.includes(n))).toEqual([]);
	});

	it("every public entry point says why", () => {
		for (const spec of [ROUTE_SPECS, ACTION_SPECS, OPERATION_SPECS].flatMap((specs) =>
			Object.values(specs),
		)) {
			if ("public" in spec) expect(spec.public.length).toBeGreaterThan(20);
		}
	});

	it("finds the routes and actions it should (the discovery itself works)", () => {
		expect(routes.has("GET /api/me")).toBe(true);
		expect(actions.has("src/lib/stripe/actions.ts#createCheckoutSession")).toBe(true);
	});
});

async function account(db: TestDb, email: string): Promise<Account> {
	const id = await insertUser(db, email);
	const stripeCustomerId = `cus_${id}`;
	await db.insert(schema.customer).values({ userId: id, stripeCustomerId });
	await db
		.insert(schema.subscription)
		.values({ id: `sub_${id}`, userId: id, stripeCustomerId, status: "active" });
	const created: Account = { id, email, stripeCustomerId, extra: {} };
	for (const seed of SEEDERS) await seed(db, created);
	return created;
}

/** Every row, in every table, that names the account: what must not change. */
async function rowsNaming(db: TestDb, who: Account) {
	const marks = [who.id, who.email, who.stripeCustomerId].map((m) => m.toLowerCase());
	const out: Record<string, string[]> = {};
	for (const table of allTables()) {
		const rows = (await db.select().from(table)) as unknown[];
		out[tableName(table)] = rows
			.map((row) => JSON.stringify(row))
			.filter((text) => marks.some((m) => text.toLowerCase().includes(m)))
			.sort();
	}
	return out;
}

function leaks(output: unknown, who: Account): string[] {
	const text = (typeof output === "string" ? output : JSON.stringify(output ?? null)).toLowerCase();
	return [who.id, who.email, who.stripeCustomerId, ...Object.values(who.extra)].filter(
		(m) => m && text.includes(m.toLowerCase()),
	);
}

describe("one account can't reach another's data (ADR-0031)", () => {
	let harness: Harness;

	beforeAll(async () => {
		state.db = await createTestDb();
		const victim = await account(state.db, "victim@example.com");
		const attacker = await account(state.db, "attacker@example.com");
		state.signedIn = { id: attacker.id, email: attacker.email };

		const call = async (key: string, init: CallInit = {}) => {
			const [method, path] = key.split(" ") as [string, string];
			const file = routes.get(key);
			if (!file) throw new Error(`no route ${key}`);
			const mod = (await import(file)) as Record<
				string,
				(r: Request, c: { params: Promise<Record<string, string>> }) => Promise<Response>
			>;
			const headers = new Headers({
				"content-type": "application/json",
				origin: "http://localhost:3000",
			});
			if (init.auth === "bearer") headers.set("authorization", `Bearer ${attacker.extra.bearer}`);
			const handler = mod[method];
			if (!handler) throw new Error(`no ${method} export in ${file}`);
			return handler(
				new Request(`http://localhost:3000${path}`, {
					method,
					headers,
					body: init.body === undefined ? undefined : JSON.stringify(init.body),
				}),
				{ params: Promise.resolve(init.params ?? {}) },
			);
		};
		const act = async (key: string, input: unknown) => {
			const [, name] = key.split("#") as [string, string];
			const file = actions.get(key);
			if (!file) throw new Error(`no action ${key}`);
			const mod = (await import(file)) as Record<string, (input: unknown) => Promise<unknown>>;
			const fn = mod[name];
			if (!fn) throw new Error(`no export ${name} in ${file}`);
			return (await fn(input)) as { data?: unknown; serverError?: unknown };
		};
		const operate = async (name: string, input: Record<string, unknown>) => {
			const operation = registry.get(name);
			if (!operation) throw new Error(`no operation ${name}`);
			return operation.run(
				{
					actor: { userId: attacker.id, via: "token", credentialId: "attacker-token" },
					user: {
						id: attacker.id,
						name: "Attacker",
						email: attacker.email,
						role: "user",
						twoFactorEnabled: false,
					},
				},
				input,
			);
		};
		harness = {
			db: state.db,
			victim,
			attacker,
			route: call,
			action: act,
			operation: operate,
			stripeCalls: state.stripeCalls,
		};
	}, 60_000);

	afterAll(() => {
		state.signedIn = null;
	});

	const entries: [string, Spec][] = [
		...Object.entries(ROUTE_SPECS),
		...Object.entries(ACTION_SPECS),
		...Object.entries(OPERATION_SPECS),
	];
	// Gone, with the operations' addresses, once the CLI is removed.
	const apiRoute = [...routes.entries()].find(([key]) => key.endsWith("/api/v1/[...path]"))?.[1];

	/** Calls an operation the way a client does: over HTTP, with the attacker's token. */
	async function overHttp(name: string, input: Record<string, unknown>) {
		const operation = registry.get(name);
		const request =
			operation &&
			requestFor(operation, input, {
				baseUrl: "http://localhost:3000/api/v1",
				headers: { authorization: `Bearer ${harness.attacker.extra.bearer}` },
			});
		if (!request || !apiRoute) throw new Error(`${name} has no address`);
		const mod = (await import(apiRoute)) as Record<string, (r: Request) => Promise<Response>>;
		const response = await mod[request.method]?.(request);
		const body = (await response?.json()) as Record<string, unknown>;
		if (!response?.ok) throw Object.assign(new Error(String(body.error)), body);
		return body;
	}

	const calls: [string, Spec, Partial<Harness>][] = entries.map(([key, spec]) => [key, spec, {}]);
	if (apiRoute) {
		for (const { name, http } of registry.operations) {
			const spec = OPERATION_SPECS[name];
			if (http && spec) calls.push([`${name} over HTTP`, spec, { operation: overHttp }]);
		}
	}
	for (const [key, spec, over] of calls) {
		if ("public" in spec) continue;
		it(key, async () => {
			const before = await rowsNaming(harness.db, harness.victim);
			const output = await spec.check({ ...harness, ...over });
			expect(await rowsNaming(harness.db, harness.victim), "the victim's rows changed").toEqual(
				before,
			);
			expect(leaks(output, harness.victim), "the answer named the victim").toEqual([]);
		});
	}
});
