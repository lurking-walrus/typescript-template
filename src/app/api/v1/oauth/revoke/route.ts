import { revokeByRefreshToken } from "@/lib/cli/sessions";

/** `<cli> logout`: ends the device's session. Always 200, per RFC 7009. */
export async function POST(request: Request) {
	try {
		const body = (await request.json()) as { token?: unknown };
		if (typeof body?.token === "string" && body.token.length <= 200) {
			await revokeByRefreshToken(body.token);
		}
	} catch {
		// A malformed body is ignored: revocation never reports whether a token was valid.
	}
	return Response.json({}, { headers: { "Cache-Control": "no-store" } });
}
