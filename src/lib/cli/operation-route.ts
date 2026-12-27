import { type Operation, OperationError } from "@/lib/operations";
import type { AppContext } from "@/operations/scope";
import { apiError, json, withCliBearer } from "./bearer";
import type { CliUser } from "./sessions";

/** The CLI's access token as an operation context. The credential is the signed-in device. */
export function cliContext(user: CliUser): AppContext {
	const { sessionId, ...account } = user;
	return { actor: { userId: user.id, via: "cli", credentialId: sessionId }, user: account };
}

/**
 * An `/api/v1` handler that runs an operation: `export const PATCH = operationRoute(setMyName);`
 * The input is the JSON body, or nothing for a GET.
 */
export function operationRoute(operation: Operation<AppContext>) {
	return withCliBearer(async (request, { user }) => {
		let input: unknown = {};
		if (request.method !== "GET") {
			try {
				input = await request.json();
			} catch {
				return apiError(400, "Body must be JSON.");
			}
		}
		try {
			return json(await operation.run(cliContext(user), input as Record<string, unknown>));
		} catch (error) {
			if (error instanceof OperationError) {
				return apiError(error.status, error.message, error.issues);
			}
			throw error;
		}
	});
}
