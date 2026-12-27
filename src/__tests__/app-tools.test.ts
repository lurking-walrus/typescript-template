import { appWiringProblems } from "@kornorg/app-tools/testing";
import { describe, expect, it } from "vitest";

describe("@kornorg/app-tools", () => {
	it("is wired, with no copied script left to drift", () => {
		expect(appWiringProblems(process.cwd())).toEqual([]);
	});
});
