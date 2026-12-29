import { afterEach, describe, expect, it, vi } from "vitest";

/** What src/env.ts refuses before the app starts. */
async function loadWithSecret(secret: string) {
	vi.resetModules();
	vi.stubEnv("SKIP_ENV_VALIDATION", "");
	vi.stubEnv("DATABASE_URL", "postgres://localhost:5432/test");
	vi.stubEnv("BETTER_AUTH_SECRET", secret);
	return (await import("@/env")).env;
}

afterEach(() => {
	vi.unstubAllEnvs();
	vi.restoreAllMocks();
});

describe("BETTER_AUTH_SECRET", () => {
	it.each(["", "x".repeat(31)])("is refused at %j, saying how to make one", async (secret) => {
		const log = vi.spyOn(console, "error").mockImplementation(() => {});
		await expect(loadWithSecret(secret)).rejects.toThrow("Invalid environment variables");
		expect(JSON.stringify(log.mock.calls)).toContain("openssl rand -base64 32");
	});

	it("is accepted at 32 characters", async () => {
		expect((await loadWithSecret("x".repeat(32))).BETTER_AUTH_SECRET).toHaveLength(32);
	});
});
