import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// The deploy job holds AWS credentials, so the tool that builds the site comes from
// this repository's lockfile, never from whatever npx finds published that day.
const read = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");

describe("the deploy builds with the pinned OpenNext", () => {
	it("pins one exact version", () => {
		expect(JSON.parse(read("package.json")).devDependencies["@opennextjs/aws"]).toMatch(
			/^\d+\.\d+\.\d+$/,
		);
	});

	it("makes SST run the installed copy", () => {
		expect(JSON.parse(read("package.json")).scripts["build:open-next"]).toBe("open-next build");
		expect(read("sst.config.ts")).toContain('buildCommand: "pnpm run build:open-next"');
		expect(read("sst.config.ts")).not.toContain("openNextVersion");
	});
});
