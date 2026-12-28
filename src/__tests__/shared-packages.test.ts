import { describe, expect, it } from "vitest";
import packageJson from "../../package.json";

describe("@kornorg/* dependencies", () => {
	it("are pinned to exact versions", () => {
		const loose = Object.entries({ ...packageJson.dependencies, ...packageJson.devDependencies })
			.filter(([name]) => name.startsWith("@kornorg/"))
			.filter(([, version]) => !/^\d+\.\d+\.\d+$/.test(version));
		expect(loose).toEqual([]);
	});
});
