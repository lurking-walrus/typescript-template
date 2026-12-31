import { readFileSync } from "node:fs";
import { cliParityProblems, goToolNames } from "@kornorg/operations/testing";
import { describe, expect, it, vi } from "vitest";
import { registry } from "@/operations/registry";

vi.mock("@/db", () => ({ db: {} }));
vi.mock("@/env", () => ({ env: {} }));

/** Every operation has a CLI command, or a reason here for having none (ADR-0033). */
describe("CLI parity", () => {
	it("every operation has a CLI command, or a reason why not", () => {
		const tools = goToolNames(readFileSync("cli/operations.go", "utf8"));
		const exempt = {
			"billing.startCheckout": "Paying happens on Stripe's pages, in a browser.",
			"billing.openPortal": "The billing portal is a web page.",
		};
		expect(cliParityProblems(registry, { tools, exempt })).toEqual([]);
	});
});
