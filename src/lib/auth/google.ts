import type { SocialCredentials } from "@kornorg/auth";

type GoogleSettings = {
	GOOGLE_CLIENT_ID?: string;
	GOOGLE_CLIENT_SECRET?: string;
};

/**
 * The Google client this app signs in with, or `undefined` when Google sign-in is off. The
 * server is built from it (src/lib/auth-options.ts) and the sign-in pages show the button by it, so the two
 * can't disagree. Read per request, never at build time.
 *
 * Each app has its own Google client, so both its id and its secret must be set.
 */
export function googleClient(settings: GoogleSettings): SocialCredentials["google"] {
	const { GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET } = settings;
	if (!GOOGLE_CLIENT_ID || !GOOGLE_CLIENT_SECRET) return undefined;
	return { clientId: GOOGLE_CLIENT_ID, clientSecret: GOOGLE_CLIENT_SECRET };
}
