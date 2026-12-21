/**
 * Two-factor sign-in (typescript-template#161, ADR-0030; ported from career-manager's
 * ADR-0076).
 *
 * better-auth's `twoFactor` plugin does the cryptography: TOTP secrets and backup codes
 * encrypted with BETTER_AUTH_SECRET, a signed short-lived `two_factor` challenge cookie,
 * attempt counters and a lockout. This module holds the decisions the plugin leaves open:
 *
 *  1. Authenticator app (TOTP) and backup codes only. No emailed codes: the inbox is already
 *     the password-reset channel, so emailed codes would make one inbox both factors.
 *  2. No trusted devices: that cookie outlives sign-out for 30 days, so a shared machine
 *     would quietly stop asking. Refused at the server, not just left out of the UI.
 *  3. No re-enrolling while it is on: the plugin would swap the secret without checking the
 *     new one. Turn it off first, then enrol again.
 *  4. No turning it off while REQUIRE_TWO_FACTOR is on.
 *  5. The second factor belongs to the account, not the sign-in method: the plugin only
 *     challenges `/sign-in/email`, so a Google sign-in would walk past it.
 *     `socialSecondFactor()` closes that.
 */
import type { BetterAuthPlugin } from "better-auth";
import { APIError, createAuthMiddleware, getSessionFromCtx } from "better-auth/api";
import { deleteSessionCookie } from "better-auth/cookies";
import { generateRandomString } from "better-auth/crypto";
import { twoFactor } from "better-auth/plugins";
import { safeNextPath, TWO_FACTOR_PAGE } from "./two-factor-page";

/** better-auth's own challenge cookie name (not exported by the plugin). */
export const TWO_FACTOR_COOKIE_NAME = "two_factor";
/** How long a sign-in may wait at the "enter your code" step. */
export const TWO_FACTOR_CHALLENGE_SECONDS = 600;

export function isSocialCallbackPath(path: string | undefined): boolean {
	return path === "/callback/:id" || path === "/oauth2/callback/:providerId";
}
/** Where a provider can finish a sign-in: the callbacks, and the id-token `/sign-in/social`. */
export function isSocialSignInPath(path: string | undefined): boolean {
	return isSocialCallbackPath(path) || path === "/sign-in/social";
}

/** Why a two-factor request must be refused before the plugin sees it, or null. */
export function twoFactorRequestRefusal(
	path: string | undefined,
	body: unknown,
	user: { twoFactorEnabled?: boolean | null } | null,
	required: boolean,
): string | null {
	if (!path?.startsWith("/two-factor/")) return null;
	const b = (body ?? {}) as { trustDevice?: unknown; method?: unknown };
	if (b.trustDevice === true) {
		return "Trusted devices are turned off. Enter a code each time you sign in.";
	}
	if (path === "/two-factor/send-otp" || path === "/two-factor/verify-otp") {
		return "Email codes aren't offered. Use your authenticator app or a backup code.";
	}
	if (path === "/two-factor/enable") {
		if (b.method === "otp") return "Email codes aren't offered. Use an authenticator app.";
		if (user?.twoFactorEnabled) {
			return "Two-factor sign-in is already on. Turn it off first to set up a new authenticator.";
		}
	}
	if (path === "/two-factor/disable" && required) {
		return "Two-factor sign-in is required here, so it can't be turned off.";
	}
	return null;
}

/** `/two-factor?next=…` for a social sign-in; `next` is reduced to a same-origin path. */
export function twoFactorRedirectFor(location: string | null | undefined, baseURL: string): string {
	let next = "/dashboard";
	if (location) {
		try {
			const base = new URL(baseURL);
			const target = new URL(location, base);
			if (target.origin === base.origin) next = `${target.pathname}${target.search}`;
		} catch {
			// Malformed location: keep the dashboard.
		}
	}
	return `${TWO_FACTOR_PAGE}?next=${encodeURIComponent(safeNextPath(next))}`;
}

function locationOf(returned: unknown): string | null {
	const headers = (returned as { headers?: unknown } | null)?.headers;
	if (headers instanceof Headers) return headers.get("location");
	if (headers && typeof headers === "object") {
		const value = (headers as Record<string, unknown>).location;
		return typeof value === "string" ? value : null;
	}
	return null;
}

/**
 * After a provider callback has made a session for a user with two-factor on, does what the
 * plugin does after a password sign-in: drop that session, issue the signed challenge cookie
 * and its attempt counter, and send the person to the code page. The plugin's own
 * `/two-factor/verify-totp` and `/verify-backup-code` then finish the sign-in.
 */
export function socialSecondFactor(): BetterAuthPlugin {
	return {
		id: "social-second-factor",
		hooks: {
			after: [
				{
					matcher: (ctx) => isSocialSignInPath(ctx.path),
					handler: createAuthMiddleware(async (ctx) => {
						const data = ctx.context.newSession;
						if (!data) return;
						const user = data.user as { id: string; twoFactorEnabled?: boolean | null };
						if (!user.twoFactorEnabled) return;

						deleteSessionCookie(ctx, true);
						await ctx.context.internalAdapter.deleteSession(data.session.token);
						ctx.context.setNewSession(null);

						const expiresAt = new Date(Date.now() + TWO_FACTOR_CHALLENGE_SECONDS * 1000);
						const identifier = `2fa-${generateRandomString(20)}`;
						await ctx.context.internalAdapter.createVerificationValue({
							value: user.id,
							identifier,
							expiresAt,
						});
						await ctx.context.internalAdapter.createVerificationValue({
							value: "0",
							identifier: `2fa-attempts-${identifier}`,
							expiresAt,
						});
						const cookie = ctx.context.createAuthCookie(TWO_FACTOR_COOKIE_NAME, {
							maxAge: TWO_FACTOR_CHALLENGE_SECONDS,
						});
						await ctx.setSignedCookie(
							cookie.name,
							identifier,
							ctx.context.secret,
							cookie.attributes,
						);
						// The id-token branch answers JSON, as /sign-in/email does.
						if (!isSocialCallbackPath(ctx.path)) {
							return ctx.json({ twoFactorRedirect: true, twoFactorMethods: ["totp"] });
						}
						throw ctx.redirect(
							twoFactorRedirectFor(locationOf(ctx.context.returned), ctx.context.baseURL),
						);
					}),
				},
			],
		},
	};
}

/** Refuses trusted devices, emailed codes, re-enrolling, and turning it off while required. */
/** How recent a sign-in must be to change two-factor without a password (Google/Apple-only). */
export const FRESH_SIGN_IN_SECONDS = 5 * 60;
const CHANGES_FACTOR = new Set([
	"/two-factor/enable",
	"/two-factor/disable",
	"/two-factor/generate-backup-codes",
]);

/**
 * A Google- or Apple-only account has no password to confirm a change to its second factor, so
 * the sign-in itself must be recent: a session someone copied an hour ago can't add their own
 * authenticator or take new backup codes. With a password, better-auth checks the password.
 */
export function staleSignInRefusal(
	path: string | undefined,
	body: unknown,
	sessionCreatedAt: Date | null,
	now = Date.now(),
): string | null {
	if (!path || !CHANGES_FACTOR.has(path)) return null;
	const password = (body as { password?: unknown } | null | undefined)?.password;
	if (typeof password === "string" && password.length > 0) return null;
	if (sessionCreatedAt && now - sessionCreatedAt.getTime() <= FRESH_SIGN_IN_SECONDS * 1000)
		return null;
	return "For your security, sign in again, then change two-factor within 5 minutes.";
}

export function twoFactorGuard(options: { required: boolean }): BetterAuthPlugin {
	return {
		id: "two-factor-guard",
		hooks: {
			before: [
				{
					matcher: (ctx) => Boolean(ctx.path?.startsWith("/two-factor/")),
					handler: createAuthMiddleware(async (ctx) => {
						const session =
							ctx.path && CHANGES_FACTOR.has(ctx.path) ? await getSessionFromCtx(ctx) : null;
						const stale = session
							? staleSignInRefusal(ctx.path, ctx.body, new Date(session.session.createdAt))
							: null;
						if (stale) throw new APIError("FORBIDDEN", { message: stale });
						const refusal = twoFactorRequestRefusal(
							ctx.path,
							ctx.body,
							(session?.user as { twoFactorEnabled?: boolean } | undefined) ?? null,
							options.required,
						);
						if (refusal) throw new APIError("BAD_REQUEST", { message: refusal });
					}),
				},
			],
		},
	};
}

/**
 * The name an authenticator app shows next to the codes: the app's host. A build without
 * env validation (CI) has no URL, so it falls back to a generic label.
 */
export function authenticatorLabel(appUrl: string | undefined): string {
	try {
		return new URL(appUrl ?? "").hostname || "App";
	} catch {
		return "App";
	}
}

/** Every two-factor plugin, configured once, for auth.ts and the tests alike. */
export function twoFactorPlugins(options: { issuer: string; required: boolean }) {
	return [
		twoFactor({
			issuer: options.issuer,
			twoFactorCookieMaxAge: TWO_FACTOR_CHALLENGE_SECONDS,
			// A Google- or Apple-only account has no password to confirm with; its session is
			// the proof. An account with a password still has to type it.
			allowPasswordless: true,
			backupCodeOptions: { storeBackupCodes: "encrypted", amount: 10 },
		}),
		twoFactorGuard({ required: options.required }),
		socialSecondFactor(),
	] satisfies BetterAuthPlugin[];
}
