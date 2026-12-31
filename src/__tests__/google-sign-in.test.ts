import { createAuth } from "@kornorg/auth";
import { createTestDb } from "@kornorg/auth/testing";
import { describe, expect, it, vi } from "vitest";
import * as schema from "@/db/schema";
import { googleClient } from "@/lib/auth/google";
import { authOptions } from "@/lib/auth-options";
import { checkGoogleSignIn } from "../../scripts/check-google-sign-in.mjs";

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
const APP = "https://acme.example.com";

describe("which Google client an app signs in with", () => {
	it("is the app's own, when both of its values are set", () => {
		expect(googleClient(own)).toEqual({ clientId: "own-id", clientSecret: "own-secret" });
	});

	it.each([{}, { GOOGLE_CLIENT_ID: "own-id" }, { GOOGLE_CLIENT_SECRET: "own-secret" }])(
		"is none with %o",
		(settings) => {
			expect(googleClient(settings)).toBeUndefined();
		},
	);
});

describe("sign-in with the app's own client", () => {
	it("comes back to the app's own address, and keeps sign-up's rules", async () => {
		state.db = await createTestDb({ schema, migrationsFolder: "drizzle" });
		const app = createAuth({
			...authOptions(),
			nextCookies: false,
			baseURL: APP,
			social: { google: googleClient(own) },
		});

		const { url } = await app.api.signInSocial({
			body: { provider: "google", callbackURL: "/dashboard" },
		});
		const query = new URL(url as string).searchParams;
		expect(query.get("client_id")).toBe("own-id");
		expect(query.get("redirect_uri")).toBe(`${APP}/api/auth/callback/google`);

		// No Terms consent: a sign-up is refused before Google.
		await expect(
			app.api.signInSocial({ body: { provider: "google", requestSignUp: true } }),
		).rejects.toThrow(/Terms/);
	});
});

describe("the post-deploy check", () => {
	const site = (button: boolean) =>
		(async () =>
			new Response(
				button ? "<span>Continue with Google</span>" : "<form></form>",
			)) as unknown as typeof fetch;
	const run = (expected: boolean, button: boolean) =>
		checkGoogleSignIn(APP, expected, site(button));

	it("passes when the button matches the credentials", async () => {
		expect(await run(false, false)).toEqual([]);
		expect(await run(true, true)).toEqual([]);
	});

	it("fails when the button and the credentials disagree", async () => {
		expect(await run(true, false)).toHaveLength(1);
		expect(await run(false, true)).toHaveLength(1);
	});
});
