import { defineConfig, devices } from "@playwright/test";

// Override with E2E_PORT when localhost:3000 is taken (e.g. another project's
// dev server). Also set NEXT_PUBLIC_APP_URL=http://localhost:<port> so auth
// origins match the server Playwright boots.
const port = Number(process.env.E2E_PORT ?? 3000);
const baseURL = `http://localhost:${port}`;

export default defineConfig({
	testDir: "./e2e",
	fullyParallel: true,
	forbidOnly: !!process.env.CI,
	retries: process.env.CI ? 2 : 0,
	workers: process.env.CI ? 1 : undefined,
	reporter: "html",
	use: {
		baseURL,
		trace: "on-first-retry",
	},
	projects: [
		{
			name: "chromium",
			use: { ...devices["Desktop Chrome"] },
		},
	],
	webServer: {
		command: `pnpm dev --port ${port}`,
		url: baseURL,
		reuseExistingServer: !process.env.CI,
		// The suite signs up a new account per test; sign-up is invitation-only by default
		// (src/lib/auth/hardening.ts), and two-factor is required by default (ADR-0030), which
		// these flows don't exercise. A dev server you started yourself needs both too.
		env: { NEXT_PUBLIC_SIGNUP_ENABLED: "true", REQUIRE_TWO_FACTOR: "false" },
	},
});
