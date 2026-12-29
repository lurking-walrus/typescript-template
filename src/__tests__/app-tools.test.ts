import { execFileSync } from "node:child_process";
import { appWiringProblems } from "@kornorg/app-tools/testing";
import { describe, expect, it } from "vitest";

describe("@kornorg/app-tools", () => {
	it("is wired, with no copied script left to drift", () => {
		expect(appWiringProblems(process.cwd())).toEqual([]);
	});

	// Dependabot updates @playwright/test but not the image a workflow names. To fix a
	// failure: node scripts/app.mjs playwright check --fix
	it("runs Playwright in an image that matches the lockfile", () => {
		execFileSync(process.execPath, ["scripts/app.mjs", "playwright", "check"], { stdio: "pipe" });
	});
});
