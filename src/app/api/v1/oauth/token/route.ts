import { z } from "zod/v4";
import { CLI_CLIENT_ID } from "@/lib/cli/identity";
import { exchangeCode, refreshSession } from "@/lib/cli/sessions";

/**
 * OAuth token endpoint for the CLI: the authorization_code grant (with PKCE)
 * and the rotating refresh_token grant. Accepts JSON or form-encoded bodies, as
 * OAuth clients send either. Answers in RFC 6749 §5 shape.
 */

const schema = z.discriminatedUnion("grant_type", [
	z.object({
		grant_type: z.literal("authorization_code"),
		client_id: z.literal(CLI_CLIENT_ID),
		code: z.string().min(8).max(200),
		code_verifier: z.string().min(43).max(128),
		redirect_uri: z.string().min(1).max(500),
	}),
	z.object({
		grant_type: z.literal("refresh_token"),
		client_id: z.literal(CLI_CLIENT_ID),
		refresh_token: z.string().min(16).max(200),
	}),
]);

const headers = { "Cache-Control": "no-store", Pragma: "no-cache" };

function oauthError(error: string, description: string, status = 400) {
	return Response.json({ error, error_description: description }, { status, headers });
}

export async function POST(request: Request) {
	const raw = await readParams(request);
	if (!raw) return oauthError("invalid_request", "Body must be JSON or form-encoded.");
	if (raw.grant_type !== "authorization_code" && raw.grant_type !== "refresh_token") {
		return oauthError("unsupported_grant_type", "Use authorization_code or refresh_token.");
	}
	const parsed = schema.safeParse(raw);
	if (!parsed.success) return oauthError("invalid_request", "Missing or malformed parameters.");
	const p = parsed.data;
	const result =
		p.grant_type === "authorization_code"
			? await exchangeCode({
					code: p.code,
					codeVerifier: p.code_verifier,
					redirectUri: p.redirect_uri,
				})
			: await refreshSession(p.refresh_token);
	if ("error" in result) return oauthError(result.error, result.error_description);
	return Response.json(result, { headers });
}

async function readParams(request: Request): Promise<Record<string, unknown> | null> {
	try {
		const type = request.headers.get("content-type") ?? "";
		if (type.includes("application/x-www-form-urlencoded")) {
			return Object.fromEntries(new URLSearchParams(await request.text()));
		}
		const body: unknown = await request.json();
		return body && typeof body === "object" ? (body as Record<string, unknown>) : null;
	} catch {
		return null;
	}
}
