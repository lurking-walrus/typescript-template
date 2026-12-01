import { createHash, randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import { CLI_CLIENT_ID, CLI_NAME } from "./identity";

/**
 * Pure pieces of the CLI's browser sign-in: OAuth 2.0 authorization code with
 * PKCE (RFC 7636) and loopback redirects (RFC 8252). No I/O, so every rule here
 * is unit-tested in oauth.test.ts. See docs/setup/cli.md and ADR-0028.
 */

/** The redirect URI of the no-browser flow: the approval page shows a code instead. */
export const OOB_REDIRECT_URI = "urn:ietf:wg:oauth:2.0:oob";

export const CODE_TTL_MS = 5 * 60_000;
/** Access tokens last an hour; the CLI refreshes them silently. */
export const ACCESS_TTL_S = 60 * 60;
/** Refresh tokens rotate on use and expire after 90 days without use. */
export const REFRESH_TTL_S = 90 * 24 * 60 * 60;

const ACCESS_PREFIX = "clia_";
const REFRESH_PREFIX = "clir_";

const secret = (bytes = 32) => randomBytes(bytes).toString("base64url");
export const newAccessToken = () => ACCESS_PREFIX + secret();
export const newRefreshToken = () => REFRESH_PREFIX + secret();

// No 0/O, 1/I/L, so a code read off one screen and typed on another survives.
const SHORT_CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";

/**
 * A loopback code travels by redirect, so it is long. An out-of-band code is
 * typed by a person, so it is short ("ABCD-EFGH", about 40 bits): it lives
 * five minutes, works once, and is useless without the CLI's PKCE verifier.
 */
export function newAuthCode(manual: boolean): string {
	if (!manual) return secret();
	let out = "";
	for (let i = 0; i < 8; i++) {
		out += SHORT_CODE_ALPHABET[randomInt(SHORT_CODE_ALPHABET.length)];
		if (i === 3) out += "-";
	}
	return out;
}

/** Lets a person type a short code in any case, with or without the dash. */
export function normalizeAuthCode(code: string): string {
	const trimmed = code.trim();
	const compact = trimmed.toUpperCase().replace(/[\s-]/g, "");
	if (compact.length === 8 && [...compact].every((c) => SHORT_CODE_ALPHABET.includes(c))) {
		return `${compact.slice(0, 4)}-${compact.slice(4)}`;
	}
	return trimmed;
}

export function sha256Hex(value: string): string {
	return createHash("sha256").update(value, "utf8").digest("hex");
}

/** RFC 7636 S256: base64url(sha256(verifier)), no padding. */
export function pkceChallenge(verifier: string): string {
	return createHash("sha256").update(verifier, "ascii").digest("base64url");
}

/** RFC 7636 §4.1: 43–128 characters of [A-Za-z0-9-._~]. */
export function isValidVerifier(verifier: string): boolean {
	return /^[A-Za-z0-9\-._~]{43,128}$/.test(verifier);
}

/** An S256 challenge is 43 base64url characters. */
export function isValidChallenge(challenge: string): boolean {
	return /^[A-Za-z0-9\-_]{43}$/.test(challenge);
}

export function verifyPkce(verifier: string, challenge: string): boolean {
	if (!isValidVerifier(verifier)) return false;
	const a = Buffer.from(pkceChallenge(verifier));
	const b = Buffer.from(challenge);
	return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * Where the approval page may send a code: the out-of-band URI, or plain http
 * to a loopback address on any port (RFC 8252 §7.3). Nothing else, so a code
 * can never be delivered to another site.
 */
export function isAllowedRedirect(uri: string): boolean {
	if (uri === OOB_REDIRECT_URI) return true;
	let u: URL;
	try {
		u = new URL(uri);
	} catch {
		return false;
	}
	if (u.protocol !== "http:" || u.username || u.password || u.hash) return false;
	return u.hostname === "127.0.0.1" || u.hostname === "localhost" || u.hostname === "[::1]";
}

/** The bearer access token from an Authorization header, or null. */
export function bearerAccessToken(header: string | null): string | null {
	if (!header) return null;
	const token = /^Bearer\s+(\S+)\s*$/i.exec(header)?.[1];
	if (!token?.startsWith(ACCESS_PREFIX) || token.length < 30 || token.length > 200) return null;
	return token;
}

const DEFAULT_DEVICE = `${CLI_NAME} CLI`;

/** Device names come from the CLI: keep them short and printable. */
export function cleanDeviceName(raw: string | null | undefined): string {
	const printable = [...(raw ?? "")]
		.filter((ch) => {
			const c = ch.codePointAt(0) ?? 0;
			return c >= 0x20 && c !== 0x7f && !(c >= 0x80 && c < 0xa0);
		})
		.join("");
	return printable.trim().slice(0, 80) || DEFAULT_DEVICE;
}

/** A validated /cli-auth request. */
export type CliAuthRequest = {
	redirectUri: string;
	codeChallenge: string;
	state: string;
	deviceName: string;
	/** No browser on the CLI's machine: show a code to type instead of redirecting. */
	manual: boolean;
};

const MALFORMED = `This sign-in link is malformed. Run \`${CLI_NAME} login\` again.`;

/** Validates the query string `<cli> login` opened /cli-auth with. */
export function parseCliAuthRequest(
	q: Record<string, string | string[] | undefined>,
): { ok: true; request: CliAuthRequest } | { ok: false; error: string } {
	const one = (k: string) => {
		const v = q[k];
		return typeof v === "string" ? v : undefined;
	};
	if (one("response_type") !== "code" || one("client_id") !== CLI_CLIENT_ID) {
		return { ok: false, error: `This sign-in link isn't from the ${CLI_NAME} CLI.` };
	}
	const redirectUri = one("redirect_uri") ?? "";
	if (!isAllowedRedirect(redirectUri)) {
		return {
			ok: false,
			error: "This sign-in link has an unsafe return address, so it was blocked.",
		};
	}
	const codeChallenge = one("code_challenge") ?? "";
	if (one("code_challenge_method") !== "S256" || !isValidChallenge(codeChallenge)) {
		return { ok: false, error: MALFORMED };
	}
	const state = one("state") ?? "";
	if (state.length < 8 || state.length > 200 || !/^[\w.~-]+$/.test(state)) {
		return { ok: false, error: MALFORMED };
	}
	return {
		ok: true,
		request: {
			redirectUri,
			codeChallenge,
			state,
			deviceName: cleanDeviceName(one("device")),
			manual: redirectUri === OOB_REDIRECT_URI,
		},
	};
}

/** Where the browser goes after Approve or Cancel in the loopback flow. */
export function loopbackRedirect(
	redirectUri: string,
	params: { code: string; state: string } | { error: "access_denied"; state: string },
): string {
	const u = new URL(redirectUri);
	for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
	return u.toString();
}
