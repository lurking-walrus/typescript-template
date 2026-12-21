import type { z } from "zod/v4";
import { needsTwoFactorSetup, TWO_FACTOR_REQUIRED_ERROR } from "@/lib/auth/two-factor-policy";
import { CLI_NAME } from "./identity";
import { bearerAccessToken } from "./oauth";
import { authenticateAccessToken, type CliUser } from "./sessions";

/**
 * Plumbing for `/api/v1` route handlers, the API the CLI (and its MCP tools)
 * call: bearer-token auth, JSON body parsing, validation errors as 422, and
 * uncacheable responses.
 *
 * Only `Authorization: Bearer …` access tokens from `<cli> login` are accepted,
 * never the session cookie, so another site can't drive a signed-in browser into
 * calling these routes (no CSRF surface). Browser and mobile routes keep using
 * `withApiSession()` under /api; don't mix the two.
 *
 *   export const GET = withCliBearer(async (_request, { user }) => json({ … }));
 */

export type CliContext = { user: CliUser };

export function json(body: unknown, status = 200): Response {
	return Response.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
}

export type ApiIssue = { path: string; message: string };

export function apiError(status: number, error: string, issues?: ApiIssue[]): Response {
	return json(issues ? { error, issues } : { error }, status);
}

export const NOT_SIGNED_IN = `Not signed in, or the sign-in expired. Run: ${CLI_NAME} login`;

/** Wraps a route handler with access-token auth. `params` is Next's route params, awaited. */
export function withCliBearer<P extends Record<string, string> = Record<string, never>>(
	handler: (request: Request, ctx: CliContext, params: P) => Promise<Response>,
) {
	return async (request: Request, route?: { params: Promise<P> }): Promise<Response> => {
		const token = bearerAccessToken(request.headers.get("authorization"));
		const user = token ? await authenticateAccessToken(token) : null;
		if (!user) {
			return new Response(JSON.stringify({ error: NOT_SIGNED_IN }), {
				status: 401,
				headers: {
					"Content-Type": "application/json",
					"Cache-Control": "private, no-store",
					"WWW-Authenticate": 'Bearer error="invalid_token"',
				},
			});
		}
		// A token minted before two-factor became required stops working until the
		// account has an authenticator (ADR-0030).
		// Imported here, not at the top, so modules that only use this file's helpers
		// don't need a full environment (their tests have none).
		const { env } = await import("@/env");
		if (needsTwoFactorSetup(user, env.REQUIRE_TWO_FACTOR)) {
			return apiError(403, TWO_FACTOR_REQUIRED_ERROR);
		}
		try {
			return await handler(request, { user }, ((await route?.params) ?? {}) as P);
		} catch (err) {
			const what = err instanceof Error ? `${err.name}: ${err.message.slice(0, 200)}` : "unknown";
			console.error("[api/v1]", request.method, new URL(request.url).pathname, what);
			return apiError(500, "Something went wrong.");
		}
	};
}

/** Parses and validates a JSON body. Returns the data, or a Response to send back. */
export async function readBody<S extends z.ZodType>(
	request: Request,
	schema: S,
): Promise<{ data: z.output<S> } | { response: Response }> {
	let raw: unknown;
	try {
		raw = await request.json();
	} catch {
		return { response: apiError(400, "Body must be JSON.") };
	}
	const parsed = schema.safeParse(raw);
	if (!parsed.success) {
		return {
			response: apiError(
				422,
				"Validation failed.",
				parsed.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })),
			),
		};
	}
	return { data: parsed.data };
}
