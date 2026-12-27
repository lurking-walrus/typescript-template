import { expect } from "vitest";
import type { TestDb } from "@/db/test-db";

/**
 * How tenant-isolation.test.ts calls each route and server action (ADR-0031).
 *
 * The test discovers every `route.ts` under src/app and every server action, and fails for
 * one that has no entry here. An entry is either:
 *
 *  - `{ public: "why" }`: the entry point takes no account's data on trust (it is the sign-in
 *    handler, it is signed by someone else, or it is the same for everyone), or
 *  - `{ check }`: it is called as the ATTACKER, with the VICTIM's ids wherever an id fits. The
 *    test then asserts, for every check, that the victim's rows did not change, that no new
 *    row names the victim, and that the answer contains none of the victim's ids or email.
 *    The check adds whatever else that entry point should promise.
 *
 * Operations (ADR-0033) are found through the registry and called directly, so one is covered
 * whether or not a route or an action uses it yet.
 *
 * Adding a route, an action or an operation means adding it here.
 */

export type Account = {
	id: string;
	email: string;
	stripeCustomerId: string;
	/** Filled in by SEEDERS (e.g. a CLI token), so a spec can use what exists in this project. */
	extra: Record<string, string>;
};

export type CallInit = {
	/** `session`: the attacker's browser session. `bearer`: the attacker's CLI token. */
	auth?: "session" | "bearer";
	body?: unknown;
	params?: Record<string, string>;
};

export type Harness = {
	db: TestDb;
	victim: Account;
	attacker: Account;
	/** Calls a route as the attacker; returns the response. */
	route: (key: string, init?: CallInit) => Promise<Response>;
	/** Calls a server action as the attacker; returns its result. */
	action: (key: string, input: unknown) => Promise<{ data?: unknown; serverError?: unknown }>;
	/** Runs an operation as the attacker; rejects with what it throws. */
	operation: (name: string, input: Record<string, unknown>) => Promise<Record<string, unknown>>;
	/** What the fake Stripe client was asked to do, newest last. */
	stripeCalls: { method: string; customer?: string }[];
};

export type Spec = { public: string } | { check: (h: Harness) => Promise<unknown> };

/** Rows only some projects have (the CLI can be removed), seeded for each account. */
export const SEEDERS: ((db: TestDb, account: Account) => Promise<void>)[] = [];

// cli:begin
SEEDERS.push(async (db, account) => {
	// Imported here, inside the CLI's fenced block, so `pnpm cli:remove` leaves no import behind.
	const schema = await import("@/db/schema");
	const { newAccessToken, sha256Hex } = await import("@/lib/cli/oauth");
	const token = newAccessToken();
	const later = new Date(Date.now() + 3_600_000);
	const [row] = await db
		.insert(schema.cliSession)
		.values({
			userId: account.id,
			deviceName: "laptop",
			accessTokenHash: sha256Hex(token),
			accessExpiresAt: later,
			refreshTokenHash: sha256Hex(`cli_refresh_${account.id}`),
			refreshExpiresAt: later,
		})
		.returning({ id: schema.cliSession.id });
	account.extra.bearer = token;
	account.extra.cliSessionId = row?.id ?? "";
});
// cli:end

export const ROUTE_SPECS: Record<string, Spec> = {
	"GET /api/auth/[...all]": {
		public:
			"better-auth's handler: it acts only on the session or credentials in the request. Its endpoints are tested in src/lib/auth/*.test.ts, account deletion included.",
	},
	"POST /api/auth/[...all]": {
		public:
			"better-auth's handler: it acts only on the session or credentials in the request. Its endpoints are tested in src/lib/auth/*.test.ts, account deletion included.",
	},
	"POST /api/webhooks/stripe": {
		public: "Called by Stripe, not a user; refused unless Stripe's signature checks out.",
	},
	"GET /api/me": {
		check: async (h) => {
			const r = await h.route("GET /api/me", { auth: "session" });
			expect(r.status).toBe(200);
			const body = (await r.json()) as { user: { id: string } };
			expect(body.user.id).toBe(h.attacker.id);
			return body;
		},
	},
	// cli:begin
	"GET /api/v1/me": {
		check: async (h) => {
			const r = await h.route("GET /api/v1/me", { auth: "bearer" });
			expect(r.status).toBe(200);
			const body = (await r.json()) as { user: { id: string } };
			expect(body.user.id).toBe(h.attacker.id);
			return body;
		},
	},
	"PATCH /api/v1/me": {
		check: async (h) => {
			const r = await h.route("PATCH /api/v1/me", {
				auth: "bearer",
				body: { name: "Changed", id: h.victim.id, userId: h.victim.id },
			});
			expect(r.status).toBe(200);
			const { eq } = await import("drizzle-orm");
			const schema = await import("@/db/schema");
			const [mine] = await h.db.select().from(schema.user).where(eq(schema.user.id, h.attacker.id));
			expect(mine?.name).toBe("Changed");
			return r.json();
		},
	},
	"POST /api/v1/oauth/token": {
		public:
			"The OAuth token endpoint: the code or refresh token in the body is the credential, and it is only ever turned into a session for the account it was issued to (src/lib/cli/sessions.test.ts).",
	},
	"POST /api/v1/oauth/revoke": {
		public:
			"RFC 7009 revocation: ends the session whose refresh token is presented, which only its holder has. It answers the same either way.",
	},
	"GET /install.sh": { public: "A static install script, the same for everyone." },
	"GET /install.ps1": { public: "A static install script, the same for everyone." },
	// cli:end
};

export const ACTION_SPECS: Record<string, Spec> = {
	"src/lib/support/actions.ts#submitSupportRequest": {
		public:
			"Anyone may write to support, signed in or not. It stores only what was sent and reads nothing back.",
	},
	"src/lib/profile/actions.ts#setDisplayName": {
		check: async (h) => {
			const result = await h.action("src/lib/profile/actions.ts#setDisplayName", {
				name: "Changed",
				id: h.victim.id,
				userId: h.victim.id,
			});
			expect(result.data).toMatchObject({ user: { id: h.attacker.id, name: "Changed" } });
			return result;
		},
	},
	"src/lib/stripe/actions.ts#createCheckoutSession": {
		check: async (h) => {
			const result = await h.action("src/lib/stripe/actions.ts#createCheckoutSession", {
				priceId: "price_test",
			});
			expect(result.data).toBeTruthy();
			expect(h.stripeCalls.at(-1)).toEqual({
				method: "checkout.sessions.create",
				customer: h.attacker.stripeCustomerId,
			});
			return result;
		},
	},
	"src/lib/stripe/actions.ts#createBillingPortalSession": {
		check: async (h) => {
			const result = await h.action("src/lib/stripe/actions.ts#createBillingPortalSession", {});
			expect(result.data).toBeTruthy();
			expect(h.stripeCalls.at(-1)).toEqual({
				method: "billingPortal.sessions.create",
				customer: h.attacker.stripeCustomerId,
			});
			return result;
		},
	},
	// cli:begin
	"src/lib/cli/actions.ts#signOutDevice": {
		check: async (h) => {
			const result = await h.action("src/lib/cli/actions.ts#signOutDevice", {
				id: h.victim.extra.cliSessionId,
			});
			expect(result.data).toBeUndefined();
			expect(result.serverError).toBe("That device isn't signed in.");
			return result;
		},
	},
	"src/lib/cli/actions.ts#decideCliAuth": {
		check: async (h) => {
			const { CLI_CLIENT_ID } = await import("@/lib/cli/identity");
			const schema = await import("@/db/schema");
			const result = await h.action("src/lib/cli/actions.ts#decideCliAuth", {
				approve: true,
				query: {
					response_type: "code",
					client_id: CLI_CLIENT_ID,
					redirect_uri: "http://127.0.0.1:53682/callback",
					code_challenge: "A".repeat(43),
					code_challenge_method: "S256",
					state: "state-12345",
					device: "laptop",
				},
			});
			expect(result.data).toMatchObject({ ok: true });
			// The code is the attacker's own: approving can't sign in as anyone else.
			const codes = await h.db.select().from(schema.cliAuthCode);
			expect(codes.map((c) => c.userId)).toEqual([h.attacker.id]);
			return result;
		},
	},
	// cli:end
};

export const OPERATION_SPECS: Record<string, Spec> = {
	"me.get": {
		check: async (h) => {
			const output = await h.operation("me.get", { id: h.victim.id });
			expect(output).toMatchObject({ user: { id: h.attacker.id } });
			return output;
		},
	},
	"me.setName": {
		check: async (h) => {
			const output = await h.operation("me.setName", {
				name: "Changed",
				id: h.victim.id,
				userId: h.victim.id,
			});
			expect(output).toMatchObject({ user: { id: h.attacker.id, name: "Changed" } });
			return output;
		},
	},
	"billing.startCheckout": {
		check: async (h) => {
			const output = await h.operation("billing.startCheckout", {
				priceId: "price_test",
				customer: h.victim.stripeCustomerId,
			});
			expect(h.stripeCalls.at(-1)?.customer).toBe(h.attacker.stripeCustomerId);
			return output;
		},
	},
	"billing.openPortal": {
		check: async (h) => {
			const output = await h.operation("billing.openPortal", {
				customer: h.victim.stripeCustomerId,
			});
			expect(h.stripeCalls.at(-1)?.customer).toBe(h.attacker.stripeCustomerId);
			return output;
		},
	},
	// cli:begin
	"devices.list": {
		check: async (h) => {
			const output = await h.operation("devices.list", { userId: h.victim.id });
			expect(output.items).toMatchObject([{ id: h.attacker.extra.cliSessionId }]);
			return output;
		},
	},
	"devices.signOut": {
		check: async (h) => {
			const refused = h.operation("devices.signOut", { id: h.victim.extra.cliSessionId });
			await expect(refused).rejects.toMatchObject({ code: "not_found" });
			return refused.catch((error) => ({ message: error.message, issues: error.issues }));
		},
	},
	// cli:end
};
