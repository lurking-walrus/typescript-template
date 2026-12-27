import { buildOpenApi, createHttpHandler, OperationError } from "@kornorg/operations";
import { env } from "@/env";
import {
	needsTwoFactorSetup,
	TWO_FACTOR_REQUIRED_ERROR,
	TWO_FACTOR_REQUIRED_MESSAGE,
} from "@/lib/auth/two-factor-policy";
import { registry } from "@/operations/registry";
import type { AppContext } from "@/operations/scope";
import { CLI_NAME } from "./identity";
import { bearerAccessToken } from "./oauth";
import { authenticateAccessToken } from "./sessions";

/**
 * `/api/v1`, the API the CLI and its MCP tools call, built from the operation registry
 * (ADR-0033). An operation with an `http` address is served here; there is no route to write.
 *
 * Only `Authorization: Bearer …` access tokens from `<cli> login` are accepted, never the
 * session cookie, so another site can't drive a signed-in browser into calling it (no CSRF
 * surface). Browser and mobile routes keep using `withApiSession()` under /api; don't mix
 * the two.
 */

const BASE_PATH = "/api/v1";

/** The access token as an operation context. The credential is the signed-in device. */
async function authenticate(request: Request): Promise<AppContext | null> {
	const token = bearerAccessToken(request.headers.get("authorization"));
	const found = token ? await authenticateAccessToken(token) : null;
	if (!found) return null;
	const { sessionId, ...user } = found;
	// The operation refuses this too. It is answered here because installed CLIs were given the
	// bare code as `error`, and that field keeps its meaning.
	if (needsTwoFactorSetup(user, env.REQUIRE_TWO_FACTOR)) {
		throw new OperationError("two_factor_required", TWO_FACTOR_REQUIRED_ERROR, {
			hint: TWO_FACTOR_REQUIRED_MESSAGE,
		});
	}
	return { actor: { userId: user.id, via: "cli", credentialId: sessionId }, user };
}

export const handleApiRequest = createHttpHandler({
	registry,
	basePath: BASE_PATH,
	authenticate,
	signInMessage: `Not signed in, or the sign-in expired. Run: ${CLI_NAME} login`,
	onError(error, operation) {
		const what =
			error instanceof Error ? `${error.name}: ${error.message.slice(0, 200)}` : "unknown";
		console.error("[api/v1]", operation, what);
	},
});

/** The document committed as ./openapi.json. `pnpm api:generate` writes it. */
export const openApiDocument = () =>
	buildOpenApi(registry, {
		title: "App API",
		version: "1",
		basePath: BASE_PATH,
		description: "Generated from the operation registry (ADR-0033). Do not edit.",
	});
