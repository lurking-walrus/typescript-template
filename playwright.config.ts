import { defineConfig, devices } from "@playwright/test";
import { mailPort, mailUrl } from "./e2e/mail";

// Override with E2E_PORT when localhost:3000 is taken (e.g. another project's
// dev server). Also set NEXT_PUBLIC_APP_URL=http://localhost:<port> so auth
// origins match the server Playwright boots.
const port = Number(process.env.E2E_PORT ?? 3000);
const baseURL = `http://localhost:${port}`;
// E2E_SERVER=start runs the suite against a production build (`pnpm exec next build` first),
// as the nightly does (.github/workflows/e2e-nightly.yml). Unset, it boots the dev server.
const production = process.env.E2E_SERVER === "start";
const mailEnv = {
	EMAIL_FROM: "noreply@e2e-nightly.app",
	AWS_REGION: "us-east-1",
	AWS_ENDPOINT_URL_SESV2: `http://127.0.0.1:${mailPort}`,
	AWS_ACCESS_KEY_ID: "e2e",
	AWS_SECRET_ACCESS_KEY: "e2e",
	AWS_SESSION_TOKEN: "",
	AWS_EC2_METADATA_DISABLED: "true",
};

export default defineConfig({
	testDir: "./e2e",
	// cli:begin
	// For a machine that has no Go, or where the CLI must not touch the keychain.
	testIgnore: process.env.E2E_SKIP_CLI === "true" ? "cli.spec.ts" : [],
	// cli:end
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
	webServer: [
		// A production build sends real mail and needs a verified address to sign in, so
		// it gets a local stand-in for SES. Forced, so your own AWS setup is never used.
		...(production ? [{ command: `node e2e/mail-sink.mts ${mailPort}`, url: mailUrl }] : []),
		{
			command: `pnpm ${production ? "start" : "dev"} --port ${port}`,
			url: baseURL,
			// A dev server already on the port is not the production build.
			reuseExistingServer: !process.env.CI && !production,
			env: {
				// The suite signs up a new account per test; sign-up is invitation-only by default
				// (`@kornorg/auth`), and two-factor is required by default (ADR-0030), which
				// these flows don't exercise. A dev server you started yourself needs both too,
				// and so does `next build` for NEXT_PUBLIC_SIGNUP_ENABLED.
				NEXT_PUBLIC_SIGNUP_ENABLED: "true",
				REQUIRE_TWO_FACTOR: "false",
				...(production ? mailEnv : {}),
			},
		},
	],
});
