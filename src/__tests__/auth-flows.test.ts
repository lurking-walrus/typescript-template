import { createAuth } from "@kornorg/auth";
import { createTestDb, defineAuthFlowSuite } from "@kornorg/auth/testing";
import { describe, expect, it, vi } from "vitest";
import { LEGAL_VERSION } from "@/content/legal/config";
import * as schema from "@/db/schema";
import { auth } from "@/lib/auth";
import { authOptions } from "@/lib/auth-options";

/**
 * The sign-in flows of `@kornorg/auth`, run against this app's migrations and options
 * (ADR-0036). A new version of the package merges only if these pass.
 */

const state = vi.hoisted(() => {
	// Enough for src/env.ts to validate, so the switches under test are its real defaults
	// (CI sets SKIP_ENV_VALIDATION, which would leave them unset).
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

// The flows hash passwords many times over, which passes 5 seconds on a CI runner.
vi.setConfig({ testTimeout: 30_000 });

defineAuthFlowSuite({
	createDb: async () => {
		const db = await createTestDb({ schema, migrationsFolder: "drizzle" });
		state.db = db;
		return db;
	},
	build: (overrides) => createAuth({ ...authOptions(), nextCookies: false, ...overrides }),
	app: { auth, policy: { signupEnabled: false, requireTwoFactor: true } },
	legalVersion: LEGAL_VERSION,
	baseURL: "http://localhost:3000",
});

describe("password policy", () => {
	it("refuses a common password on reset and on change", async () => {
		state.db = await createTestDb({ schema, migrationsFolder: "drizzle" });
		let resetUrl = "";
		const app = createAuth({
			...authOptions(),
			nextCookies: false,
			signupEnabled: true,
			requireTwoFactor: false,
			requireEmailVerification: false,
			sendEmail: async (email) => {
				if (email.kind === "reset-password") resetUrl = email.url;
			},
		});
		const email = "policy@example.com";
		const password = "a long enough passphrase 1";
		const signedUp = await app.api.signUpEmail({
			body: { email, password, name: "Policy", legalAcceptedVersion: LEGAL_VERSION } as never,
			asResponse: true,
		});
		const headers = new Headers({
			cookie: signedUp.headers
				.getSetCookie()
				.map((cookie) => cookie.split(";")[0])
				.join("; "),
		});
		const common = "iloveyou1234";

		await expect(
			app.api.changePassword({
				body: { currentPassword: password, newPassword: common },
				headers,
			}),
		).rejects.toThrow(/too common/);

		await app.api.requestPasswordReset({ body: { email, redirectTo: "/reset-password" } });
		const token = new URL(resetUrl).pathname.split("/").pop() ?? "";
		await expect(app.api.resetPassword({ body: { token, newPassword: common } })).rejects.toThrow(
			/too common/,
		);
	}, 30_000);
});
