import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import packageJson from "../../package.json";

describe("@kornorg/* dependencies", () => {
	it("are pinned to exact versions", () => {
		const loose = Object.entries({ ...packageJson.dependencies, ...packageJson.devDependencies })
			.filter(([name]) => name.startsWith("@kornorg/"))
			.filter(([, version]) => !/^\d+\.\d+\.\d+$/.test(version));
		expect(loose).toEqual([]);
	});

	it("are updated together, in one Dependabot group", () => {
		const config = readFileSync(".github/dependabot.yml", "utf8");
		expect(config).toMatch(/^ {6}kornorg:\n {8}patterns:\n {10}- "@kornorg\/\*"\n {6}\S/m);
		expect(config).toMatch(/exclude-patterns:\n {10}- "@kornorg\/\*"/);
	});
});
