import { createAuth } from "@kornorg/auth";
import { createTestDb, defineAuthFlowSuite } from "@kornorg/auth/testing";
import { vi } from "vitest";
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
