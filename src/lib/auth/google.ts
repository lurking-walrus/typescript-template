import type { SocialCredentials } from "@kornorg/auth";

/**
 * The one redirect address of the company's shared Google client. The relay there forwards
 * Google's answer to the app (lurking-walrus/org-site, docs/google-relay.md), for the hosts
 * listed in its src/lib/google-relay/apps.ts.
 */
export const GOOGLE_RELAY_URI = "https://lurkingwalrus.com/api/google/callback";

type GoogleSettings = {
	GOOGLE_CLIENT_ID?: string;
	GOOGLE_CLIENT_SECRET?: string;
	GOOGLE_SHARED_CLIENT_ID?: string;
	GOOGLE_SHARED_CLIENT_SECRET?: string;
	NEXT_PUBLIC_APP_URL?: string;
	DEPLOY_ENV?: string;
};

/**
 * The host the relay sends Google's answer to, or `undefined` where it can't: it only reaches
 * a public https host on the default port, never localhost or a preview stage.
 */
function relayHost({ NEXT_PUBLIC_APP_URL: url, DEPLOY_ENV }: GoogleSettings): string | undefined {
	if (DEPLOY_ENV === "preview" || !url || !URL.canParse(url)) return undefined;
	const { protocol, hostname, port } = new URL(url);
	const local = /(^|\.)localhost$|^127\.|^\[::1\]$/.test(hostname);
	return protocol === "https:" && !port && !local ? hostname : undefined;
}

/**
 * The Google client this app signs in with, or `undefined` when Google sign-in is off. The
 * server is built from it (src/lib/auth-options.ts) and the sign-in pages show the button by
 * it, so the two can't disagree. Read per request, never at build time.
 *
 * The app's own client wins when both its id and secret are set. Otherwise the company's shared
 * client, through the relay. An id and a secret are only ever taken from the same pair.
 */
export function googleClient(settings: GoogleSettings): SocialCredentials["google"] {
	const { GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET } = settings;
	if (GOOGLE_CLIENT_ID && GOOGLE_CLIENT_SECRET) {
		return { clientId: GOOGLE_CLIENT_ID, clientSecret: GOOGLE_CLIENT_SECRET };
	}
	const { GOOGLE_SHARED_CLIENT_ID, GOOGLE_SHARED_CLIENT_SECRET } = settings;
	const app = relayHost(settings);
	if (GOOGLE_SHARED_CLIENT_ID && GOOGLE_SHARED_CLIENT_SECRET && app) {
		return {
			clientId: GOOGLE_SHARED_CLIENT_ID,
			clientSecret: GOOGLE_SHARED_CLIENT_SECRET,
			relay: { redirectURI: GOOGLE_RELAY_URI, app },
		};
	}
	return undefined;
}
