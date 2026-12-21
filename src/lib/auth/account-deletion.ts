/**
 * Self-serve account deletion (ADR-0031) as a better-auth plugin, so src/lib/auth.ts and the
 * tests run the same policy.
 *
 * Why not better-auth's built-in `/delete-user`: without a password in the body it accepts any
 * session younger than a day, it never asks for the second factor, and it offers an
 * emailed-link branch. Each is weaker than ADR-0031, so the built-in stays off (it is off
 * unless `user.deleteUser.enabled`) and this endpoint is the one way an account is deleted.
 * It asks for, in order:
 *
 *  1. The word DELETE, typed.
 *  2. The password when the account has one; otherwise (Google or Apple only) a session
 *     created within the last 5 minutes, i.e. a fresh sign-in.
 *  3. The second factor when it is on: a code from the authenticator, or an unused backup
 *     code, checked here against the plugin's own encrypted columns.
 *
 * Session cookies only. A request carrying an `Authorization` header is refused outright: a
 * CLI token (or anything else that signs in by header) must never be able to delete the
 * account, and nothing that authenticates that way is a person who just typed a password.
 *
 * Failures answer 400 or 403, never 401: the mobile app reads 401 as "signed out" and would
 * drop its session over a mistyped password.
 */
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import type { BetterAuthPlugin } from "better-auth";
import { APIError, createAuthEndpoint, sensitiveSessionMiddleware } from "better-auth/api";
import { deleteSessionCookie } from "better-auth/cookies";
import { symmetricDecrypt } from "better-auth/crypto";
import { z } from "zod/v4";
import { ACCOUNT_DELETION_PATH, deletionRequestRefusal } from "./account-deletion-rules";

export const ACCOUNT_DELETION_ERROR = {
	headerCredential: "TOKEN_CANNOT_DELETE_ACCOUNT",
	invalidPassword: "INVALID_PASSWORD",
	invalidCode: "INVALID_TWO_FACTOR_CODE",
	locked: "TWO_FACTOR_LOCKED",
	unreadableSecond: "TWO_FACTOR_SECRET_UNREADABLE",
	failed: "ACCOUNT_DELETION_FAILED",
} as const;

/** A refusal from the app's own cleanup whose message is safe to show (e.g. billing). */
export class AccountDeletionBlockedError extends Error {
	override name = "AccountDeletionBlockedError";
}

export type DeletedAccount = { id: string; email: string };

export type AccountDeletionOptions = {
	/**
	 * Removes the account's data: in src/lib/auth.ts, billing first, then
	 * `purgeAccountRows()` (src/lib/auth/account-purge.ts). Throwing stops the deletion
	 * before better-auth's own rows go, so the person can still sign in and try again.
	 */
	deleteAccountData?: (account: DeletedAccount) => Promise<void>;
};

const BASE32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

function base32Bytes(text: string): Buffer {
	let bits = "";
	for (const ch of text.replace(/=+$/, "").toUpperCase()) {
		const i = BASE32.indexOf(ch);
		if (i === -1) throw new Error("not base32");
		bits += i.toString(2).padStart(5, "0");
	}
	return Buffer.from(bits.match(/.{8}/g)?.map((b) => Number.parseInt(b, 2)) ?? []);
}

/**
 * The key the twoFactor plugin verifies with: the stored secret's UTF-8 bytes, or, for a
 * secret imported as `base32:<secret>`, its decoded bytes (the plugin's decryptTOTPSecret).
 */
export function totpKey(storedSecret: string): Buffer {
	return storedSecret.startsWith("base32:")
		? base32Bytes(storedSecret.slice("base32:".length))
		: Buffer.from(storedSecret, "utf8");
}

/** RFC 6238 TOTP as the plugin checks it: 6 digits, 30-second steps, one step of drift either way. */
export function verifyTotp(key: Buffer, code: string, at = Date.now()): boolean {
	const digits = code.replace(/\s/g, "");
	if (!/^\d{6}$/.test(digits)) return false;
	const step = Math.floor(at / 1000 / 30);
	let ok = false;
	for (const drift of [-1, 0, 1]) {
		const counter = Buffer.alloc(8);
		counter.writeBigUInt64BE(BigInt(step + drift));
		const mac = createHmac("sha1", key).update(counter).digest();
		const offset = (mac.at(-1) ?? 0) & 0xf;
		const n = (mac.readUInt32BE(offset) & 0x7fffffff) % 1_000_000;
		// No early return: every window is computed, so timing says nothing.
		if (timingSafeEqual(Buffer.from(n.toString().padStart(6, "0")), Buffer.from(digits))) ok = true;
	}
	return ok;
}

/** A short, non-reversible id for a log line. */
export function hashedAccountId(userId: string): string {
	return createHash("sha256").update(userId).digest("hex").slice(0, 16);
}

const bodySchema = z.object({
	confirm: z.string().max(64),
	password: z.string().max(1024).optional(),
	code: z.string().max(64).optional(),
});

type Enrolment = { secret: string; backupCodes: string; lockedUntil?: Date | string | null };

export function accountDeletion(options: AccountDeletionOptions = {}): BetterAuthPlugin {
	return {
		id: "account-deletion",
		endpoints: {
			deleteAccount: createAuthEndpoint(
				ACCOUNT_DELETION_PATH,
				{ method: "POST", body: bodySchema, use: [sensitiveSessionMiddleware] },
				async (ctx) => {
					if (ctx.headers?.get("authorization")) {
						throw new APIError("FORBIDDEN", {
							message:
								"A sign-in token can't delete an account. Sign in and delete it from Settings. Nothing was deleted.",
							code: ACCOUNT_DELETION_ERROR.headerCredential,
						});
					}
					const { session, user } = ctx.context.session as unknown as {
						session: { createdAt: Date | string };
						user: { id: string; email: string; twoFactorEnabled?: boolean | null };
					};
					const accounts = await ctx.context.internalAdapter.findAccounts(user.id);
					const credential = accounts.find((a) => a.providerId === "credential" && a.password);
					const twoFactorEnabled = user.twoFactorEnabled === true;

					const refusal = deletionRequestRefusal(ctx.body, {
						hasPassword: Boolean(credential),
						twoFactorEnabled,
						sessionAgeMs: Date.now() - new Date(session.createdAt).getTime(),
					});
					if (refusal) {
						throw new APIError("BAD_REQUEST", { message: refusal.message, code: refusal.code });
					}

					if (credential?.password) {
						const ok = await ctx.context.password.verify({
							hash: credential.password,
							password: ctx.body.password ?? "",
						});
						if (!ok) {
							throw new APIError("FORBIDDEN", {
								message: "That password isn't right. Nothing was deleted.",
								code: ACCOUNT_DELETION_ERROR.invalidPassword,
							});
						}
					}

					if (twoFactorEnabled) {
						const row = await ctx.context.adapter.findOne<Enrolment>({
							model: "twoFactor",
							where: [{ field: "userId", value: user.id }],
						});
						if (row?.lockedUntil && new Date(row.lockedUntil).getTime() > Date.now()) {
							throw new APIError("FORBIDDEN", {
								message:
									"Too many wrong codes. Wait a few minutes and try again. Nothing was deleted.",
								code: ACCOUNT_DELETION_ERROR.locked,
							});
						}
						let key: Buffer;
						let backupCodes: unknown;
						try {
							if (!row) throw new Error("no enrolment row");
							const secretConfig = ctx.context.secretConfig;
							key = totpKey(await symmetricDecrypt({ key: secretConfig, data: row.secret }));
							backupCodes = JSON.parse(
								await symmetricDecrypt({ key: secretConfig, data: row.backupCodes }),
							);
						} catch {
							throw new APIError("BAD_REQUEST", {
								message:
									"Your authenticator setup can't be read. Contact support to delete the account. Nothing was deleted.",
								code: ACCOUNT_DELETION_ERROR.unreadableSecond,
							});
						}
						const code = (ctx.body.code ?? "").trim();
						const codeOk =
							verifyTotp(key, code) || (Array.isArray(backupCodes) && backupCodes.includes(code));
						if (!codeOk) {
							throw new APIError("FORBIDDEN", {
								message:
									"That code didn't work. Check the time on your device, or use a backup code. Nothing was deleted.",
								code: ACCOUNT_DELETION_ERROR.invalidCode,
							});
						}
					}

					// The app's data first: if it throws (billing couldn't be cancelled, the database
					// refused), better-auth's rows are untouched and the person can sign in again.
					try {
						await options.deleteAccountData?.({ id: user.id, email: user.email });
					} catch (err) {
						ctx.context.logger.error(
							`account deletion failed (${hashedAccountId(user.id)}): ${(err as Error).message}`,
						);
						throw new APIError("SERVICE_UNAVAILABLE", {
							message:
								err instanceof AccountDeletionBlockedError
									? err.message
									: "The account couldn't be deleted, and your data is still here. Try again in a minute.",
							code: ACCOUNT_DELETION_ERROR.failed,
						});
					}

					// better-auth's own rows. After the app's purge the user row is already gone and
					// these delete nothing; without one (tests) they ARE the deletion.
					await ctx.context.adapter.deleteMany({
						model: "twoFactor",
						where: [{ field: "userId", value: user.id }],
					});
					await ctx.context.internalAdapter.deleteUserSessions(user.id);
					await ctx.context.internalAdapter.deleteUser(user.id);
					deleteSessionCookie(ctx);
					// No personal data in the log: a hashed id, for the operator only.
					ctx.context.logger.info(`account deleted (${hashedAccountId(user.id)})`);
					return ctx.json({ deleted: true as const });
				},
			),
		},
		rateLimit: [
			// A password and a six-digit code can both be guessed in bulk; a person needs a few tries.
			{ pathMatcher: (path) => path === ACCOUNT_DELETION_PATH, window: 60, max: 5 },
		],
	};
}
