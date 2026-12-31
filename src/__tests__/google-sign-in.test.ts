import { createAuth } from "@kornorg/auth";
import { createTestDb } from "@kornorg/auth/testing";
import { describe, expect, it, vi } from "vitest";
import * as schema from "@/db/schema";
import { GOOGLE_RELAY_URI, googleClient } from "@/lib/auth/google";
import { authOptions } from "@/lib/auth-options";
import { checkGoogleSignIn, RELAY } from "../../scripts/check-google-sign-in.mjs";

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
vi.setConfig({ testTimeout: 30_000 });

const own = { GOOGLE_CLIENT_ID: "own-id", GOOGLE_CLIENT_SECRET: "own-secret" };
const shared = {
	GOOGLE_SHARED_CLIENT_ID: "shared-id",
	GOOGLE_SHARED_CLIENT_SECRET: "shared-secret",
};
const live = { NEXT_PUBLIC_APP_URL: "https://acme.example.com", DEPLOY_ENV: "production" };
const relay = { redirectURI: GOOGLE_RELAY_URI, app: "acme.example.com" };

describe("which Google client an app signs in with", () => {
	it("is none until credentials exist", () => {
		expect(googleClient(live)).toBeUndefined();
	});

	it("is the shared client, through the relay, by default", () => {
		expect(googleClient({ ...live, ...shared })).toEqual({
			clientId: "shared-id",
			clientSecret: "shared-secret",
			relay,
		});
	});

	it("is the app's own client, with no relay, when both of its values are set", () => {
		expect(googleClient({ ...live, ...shared, ...own })).toEqual({
			clientId: "own-id",
			clientSecret: "own-secret",
		});
	});

	// Every combination of the four values: an id and a secret always come from one pair.
	it("never mixes one client's id with the other's secret", () => {
		const all = Object.entries({ ...own, ...shared });
		for (let mask = 0; mask < 2 ** all.length; mask++) {
			const set = Object.fromEntries(all.filter((_, i) => mask & (1 << i)));
			const client = googleClient({ ...live, ...set });
			if (!client) continue;
			expect([client.clientId, client.clientSecret]).toEqual(
				client.relay ? ["shared-id", "shared-secret"] : ["own-id", "own-secret"],
			);
		}
	});

	it.each([
		["http://localhost:3000", undefined],
		["https://localhost", "production"],
		["https://app.localhost", "production"],
		["https://127.0.0.1", "production"],
		["http://acme.example.com", "production"],
		["https://acme.example.com:8443", "production"],
		["https://d111.cloudfront.net", "preview"],
		["not a url", "production"],
		[undefined, "production"],
	])("leaves Google off at %s (%s), which the relay can't reach", (url, stage) => {
		expect(
			googleClient({ ...shared, NEXT_PUBLIC_APP_URL: url, DEPLOY_ENV: stage }),
		).toBeUndefined();
	});

	it("still uses an app's own client on localhost", () => {
		expect(googleClient({ ...own, NEXT_PUBLIC_APP_URL: "http://localhost:3000" })).toMatchObject({
			clientId: "own-id",
		});
	});
});

describe("sign-in through the relay", () => {
	it("sends Google to the relay with the app's host, and keeps sign-up's rules", async () => {
		state.db = await createTestDb({ schema, migrationsFolder: "drizzle" });
		const app = createAuth({
			...authOptions(),
			nextCookies: false,
			baseURL: live.NEXT_PUBLIC_APP_URL,
			social: { google: googleClient({ ...live, ...shared }) },
		});

		const { url } = await app.api.signInSocial({
			body: { provider: "google", callbackURL: "/dashboard" },
		});
		const query = new URL(url as string).searchParams;
		expect(query.get("client_id")).toBe("shared-id");
		expect(query.get("redirect_uri")).toBe(GOOGLE_RELAY_URI);
		expect(query.get("state")).toMatch(/^acme\.example\.com~.+/);

		// No Terms consent: a sign-up is refused before Google, relay or not.
		await expect(
			app.api.signInSocial({ body: { provider: "google", requestSignUp: true } }),
		).rejects.toThrow(/Terms/);
	});
});

describe("the post-deploy check", () => {
	/** A site with or without the button, and a relay that lists `listed`. */
	const world = (button: boolean, listed = "acme.example.com") =>
		(async (input: string) => {
			if (!input.startsWith(RELAY)) {
				return new Response(button ? "<span>Continue with Google</span>" : "<form></form>");
			}
			const host = new URL(input).searchParams.get("state")?.split("~")[0];
			return host === listed
				? new Response(null, { status: 302, headers: { location: `https://${host}/x` } })
				: new Response(null, { status: 400 });
		}) as typeof fetch;
	const run = (clients: { own: boolean; shared: boolean }, site: typeof fetch) =>
		checkGoogleSignIn("https://acme.example.com", clients, site);

	it("uses the app's relay address", () => {
		expect(RELAY).toBe(GOOGLE_RELAY_URI);
	});

	it("passes when the button matches the credentials", async () => {
		expect(await run({ own: false, shared: false }, world(false))).toEqual([]);
		expect(await run({ own: false, shared: true }, world(true))).toEqual([]);
		// An own client needs no relay entry.
		expect(await run({ own: true, shared: true }, world(true, "other.example"))).toEqual([]);
	});

	it("fails when the button and the credentials disagree", async () => {
		expect(await run({ own: true, shared: false }, world(false))).toHaveLength(1);
		expect(await run({ own: false, shared: false }, world(true))).toHaveLength(1);
	});

	it("fails when the relay doesn't list the host", async () => {
		const problems = await run({ own: false, shared: true }, world(true, "other.example"));
		expect(problems).toEqual([expect.stringContaining("apps.ts")]);
	});
});
