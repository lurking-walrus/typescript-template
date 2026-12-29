import { resolve } from "node:path";
import { defineConfig } from "vitest/config";

export default defineConfig({
	test: {
		environment: "node",
		// So a test's vi.mock("next/headers") reaches the package's session helpers too.
		server: { deps: { inline: ["@kornorg/auth"] } },
		include: ["src/**/*.test.{ts,tsx}", "shared/src/**/*.test.ts"],
		coverage: {
			provider: "v8",
			include: ["src/**/*.{ts,tsx}"],
			exclude: ["src/**/*.test.{ts,tsx}", "src/**/*.d.ts"],
		},
	},
	resolve: {
		alias: {
			"@": resolve(__dirname, "./src"),
		},
	},
});
