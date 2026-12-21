/**
 * Sign-up while public sign-up is closed: single-use invitations (typescript-template#161,
 * ported from career-manager's ADR-0114).
 *
 * Pure policy: no `db` and no `auth` import, so the rules are pinned by tests. The store is
 * injected.
 *
 * An invitation is a code the operator issues (`pnpm invite:create`), stored only as a
 * SHA-256, single use, expiring, optionally bound to one email address. It buys exactly one
 * thing: passing the "sign-up is closed" check. The Terms consent, the password policy, the
 * rate limits and account linking all run unchanged.
 *
 * Where the code travels: the email form sends it in the sign-up body; a Google or Apple
 * sign-up sends it in `additionalData`, and the social gate puts only its HASH into the
 * server-trusted OAuth state. It is spent with one atomic UPDATE when the user row is about
 * to be created, so two simultaneous sign-ups can't both use it.
 */
import { createHash, randomInt } from "node:crypto";
import type { BetterAuthPlugin } from "better-auth";
import { APIError, createAuthMiddleware } from "better-auth/api";
import { ALPHABET, CODE_LENGTH, GROUP, normalizeInviteCode } from "./signup-invite-code";

export { normalizeInviteCode };

export const INVITE_DEFAULT_DAYS = 7;
export const INVITE_MAX_DAYS = 30;

/** `ABCDE-FGHJK-MNPQR-STVWX`, from the CSPRNG. */
export function generateInviteCode(): string {
	let raw = "";
	for (let i = 0; i < CODE_LENGTH; i++) raw += ALPHABET[randomInt(ALPHABET.length)];
	return (raw.match(new RegExp(`.{${GROUP}}`, "g")) ?? [raw]).join("-");
}

export function hashInviteCode(normalized: string): string {
	return createHash("sha256").update(`signup-invite:${normalized}`).digest("hex");
}

/** The stored hash for whatever the person presented, or null when it can't be a code. */
export function inviteHashOf(input: unknown): string | null {
	const normalized = normalizeInviteCode(input);
	return normalized ? hashInviteCode(normalized) : null;
}

export type InviteStore = {
	/** Redeemable now (exists, unused, unexpired, unrevoked, address matches)? Doesn't spend it. */
	isRedeemable(codeHash: string, email?: string): Promise<boolean>;
	/** Atomically spend it for `email`. False when it wasn't redeemable. One caller can win. */
	redeem(codeHash: string, email: string): Promise<boolean>;
};

export const INVITE_REQUIRED_MESSAGE = "Sign-up is by invitation only right now.";
export const INVITE_REFUSED_MESSAGE =
	"That invitation can't be used. It may have expired, been used already, or been issued to a different email address.";
export const CONSENT_MESSAGE = "You must accept the current Terms of Service and Privacy Policy.";

type Ctx = { path?: string; body?: unknown } | null | undefined;

/** The invitation hash a user-creation request carries, from the one place each door puts it. */
export function inviteHashFromCreation(ctx: Ctx, oauthServerContext: unknown): string | null {
	const path = ctx?.path;
	const body = ctx?.body as
		| { inviteCode?: unknown; additionalData?: { inviteCode?: unknown } }
		| undefined;
	if (path === "/sign-up/email") return inviteHashOf(body?.inviteCode);
	if (path === "/sign-in/social") return inviteHashOf(body?.additionalData?.inviteCode);
	if (path?.startsWith("/callback/")) {
		const hash = (oauthServerContext as { inviteHash?: unknown } | null | undefined)?.inviteHash;
		return typeof hash === "string" && /^[0-9a-f]{64}$/.test(hash) ? hash : null;
	}
	return null;
}

/** Admission: open to the public, or the request carries a redeemable invitation. */
export function admitSignup(options: {
	isPublicSignupOpen: () => Promise<boolean>;
	store: InviteStore;
}) {
	return async (invite?: unknown, email?: unknown): Promise<boolean> => {
		if (await options.isPublicSignupOpen()) return true;
		const hash = inviteHashOf(invite);
		if (!hash) return false;
		return options.store.isRedeemable(
			hash,
			typeof email === "string" ? email.trim().toLowerCase() : undefined,
		);
	};
}

/** Nothing sent, or something sent that is no good. */
export function closedSignupMessage(invite: unknown): string {
	return invite === undefined || invite === null || invite === ""
		? INVITE_REQUIRED_MESSAGE
		: INVITE_REFUSED_MESSAGE;
}

/**
 * `databaseHooks.user.create.before`. Runs the consent stamp first (an account with no
 * consent is refused before an invitation is spent), then, only while public sign-up is
 * closed and only on the sign-up doors, spends the invitation for the address being created.
 * Any other creation path is unchanged.
 */
export function redeemInviteOnCreate<R>(options: {
	isPublicSignupOpen: () => Promise<boolean>;
	store: InviteStore;
	stamp: (data: Record<string, unknown>, ctx: Ctx) => Promise<R | undefined>;
	oauthServerContext: () => Promise<unknown>;
}) {
	return async <T extends Record<string, unknown>>(data: T, ctx: Ctx) => {
		const stamped = await options.stamp(data, ctx);
		const path = ctx?.path;
		const isDoor =
			path === "/sign-up/email" || path === "/sign-in/social" || path?.startsWith("/callback/");
		if (!isDoor || (await options.isPublicSignupOpen())) return stamped;
		const hash = inviteHashFromCreation(
			ctx,
			path?.startsWith("/callback/") ? await options.oauthServerContext() : undefined,
		);
		const email = typeof data.email === "string" ? data.email.trim().toLowerCase() : "";
		if (!hash || !email || !(await options.store.redeem(hash, email))) {
			throw new APIError("FORBIDDEN", { message: INVITE_REFUSED_MESSAGE });
		}
		return stamped;
	};
}

/**
 * `/sign-up/email`: sign-up must be open or carry a redeemable invitation, and the form must
 * submit the Terms version it showed.
 */
export function emailSignUpGate(options: {
	legalVersion: string;
	admit: (invite?: unknown, email?: unknown) => Promise<boolean>;
}): BetterAuthPlugin {
	return {
		id: "email-sign-up-gate",
		hooks: {
			before: [
				{
					matcher: (ctx) => ctx.path === "/sign-up/email",
					handler: createAuthMiddleware(async (ctx) => {
						const body = ctx.body as
							| { inviteCode?: unknown; email?: unknown; legalAcceptedVersion?: unknown }
							| undefined;
						if (!(await options.admit(body?.inviteCode, body?.email))) {
							throw new APIError("FORBIDDEN", { message: closedSignupMessage(body?.inviteCode) });
						}
						if (body?.legalAcceptedVersion !== options.legalVersion) {
							throw new APIError("BAD_REQUEST", { message: CONSENT_MESSAGE });
						}
					}),
				},
			],
		},
	};
}
