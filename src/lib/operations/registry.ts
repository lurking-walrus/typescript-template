import type { AnyOperation, OperationContext } from "./define";

const NAME = /^[a-z][a-zA-Z0-9]*(\.[a-z][a-zA-Z0-9]*)+$/;

/** `me.setName` as `me_set_name`, the form an agent's tool list and a CLI command use. */
export function toolName(operationName: string): string {
	return operationName
		.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`)
		.replaceAll(".", "_");
}

export type OperationRegistry<Context extends OperationContext> = {
	readonly operations: readonly AnyOperation<Context>[];
	get(name: string): AnyOperation<Context> | undefined;
};

/**
 * Every operation an app has. Calling an operation doesn't need this (`operation.run` does
 * everything); the list is for whatever has to cover all of them: the API, generated clients
 * and the tests. Throws on a name that is malformed or that would collide in a generated tool.
 */
export function createRegistry<Context extends OperationContext>(
	operations: readonly AnyOperation<Context>[],
): OperationRegistry<Context> {
	const byName = new Map<string, AnyOperation<Context>>();
	const byTool = new Map<string, string>();
	for (const operation of operations) {
		const { name } = operation;
		if (!NAME.test(name)) {
			throw new Error(`Operation name "${name}" must look like "resource.verb" in camelCase.`);
		}
		const tool = toolName(name);
		const taken = byTool.get(tool);
		if (taken) throw new Error(`Operations "${taken}" and "${name}" are both the tool "${tool}".`);
		byTool.set(tool, name);
		byName.set(name, operation);
	}
	return { operations: [...operations], get: (name) => byName.get(name) };
}
