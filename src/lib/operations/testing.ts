import { z } from "zod/v4";
import type { OperationContext } from "./define";
import type { OperationRegistry } from "./registry";

/**
 * What an app's own test runs to prove its registry can be turned into an API and a client.
 * Returns one line per problem, so `expect(registryProblems(registry)).toEqual([])` shows all
 * of them. Not called at startup: building every JSON Schema is wasted work in production.
 */
export function registryProblems<Context extends OperationContext>(
	registry: OperationRegistry<Context>,
): string[] {
	const problems: string[] = [];
	for (const { name, description, input, output } of registry.operations) {
		if (description.trim().length < 20) {
			problems.push(`${name}: describe what it does and when to use it`);
		}
		for (const [label, schema, io] of [
			["input", input, "input"],
			["output", output, "output"],
		] as const) {
			try {
				z.toJSONSchema(schema, { io });
			} catch (error) {
				problems.push(`${name}: ${label}: ${error instanceof Error ? error.message : error}`);
			}
		}
	}
	return problems;
}
