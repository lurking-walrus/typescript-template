import { z } from "zod/v4";
import type { AnyOperation, OperationContext } from "./define";
import { DRY_RUN_HEADER, endpointOf } from "./endpoint";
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
	for (const operation of registry.operations) {
		const { name, description, input, output } = operation;
		if (description.trim().length < 20) {
			problems.push(`${name}: describe what it does and when to use it`);
		}
		for (const [label, schema, io] of [
			["input", input, "input"],
			["output", output, "output"],
		] as const) {
			try {
				// A reference points inside this one schema, so it would dangle in the API document.
				if (JSON.stringify(z.toJSONSchema(schema, { io })).includes('"$ref"')) {
					problems.push(`${name}: ${label}: a recursive schema can't be published`);
				}
			} catch (error) {
				problems.push(`${name}: ${label}: ${error instanceof Error ? error.message : error}`);
			}
		}
		if ("items" in output.shape && !("nextCursor" in output.shape && "cursor" in input.shape)) {
			problems.push(`${name}: a list needs pageInput and page()`);
		}
		try {
			endpointOf(operation);
		} catch (error) {
			problems.push(error instanceof Error ? error.message : String(error));
		}
	}
	return problems;
}

/** The request a client sends to call an operation, or null when the API doesn't offer it. */
export function requestFor<Context extends OperationContext>(
	operation: AnyOperation<Context>,
	input: Record<string, unknown>,
	options: { baseUrl: string; headers?: Record<string, string>; dryRun?: boolean },
): Request | null {
	const endpoint = endpointOf(operation);
	if (!endpoint) return null;
	const rest = { ...input };
	const path = endpoint.segments.map(({ value, param }) => {
		if (!param) return value;
		delete rest[value];
		return encodeURIComponent(String(input[value]));
	});
	const url = new URL(`${options.baseUrl}/${path.join("/")}`);
	if (!endpoint.hasBody) {
		for (const [key, value] of Object.entries(rest)) {
			for (const one of [value].flat()) url.searchParams.append(key, String(one));
		}
	}
	return new Request(url, {
		method: endpoint.method,
		headers: {
			"content-type": "application/json",
			...(options.dryRun ? { [DRY_RUN_HEADER]: "true" } : {}),
			...options.headers,
		},
		body: endpoint.hasBody ? JSON.stringify(rest) : undefined,
	});
}
