import { and, desc, eq, gt, isNull } from "drizzle-orm";
import { db } from "@/db";
import { cliAuthCode, cliSession, user } from "@/db/schema";
import { ownedBy } from "@/lib/auth/ownership";
import { CLI_NAME } from "./identity";
import {
	ACCESS_TTL_S,
	CODE_TTL_MS,
	cleanDeviceName,
	newAccessToken,
	newAuthCode,
	newRefreshToken,
	normalizeAuthCode,
	OOB_REDIRECT_URI,
	REFRESH_TTL_S,
	sha256Hex,
	verifyPkce,
} from "./oauth";

/**
 * CLI sign-in state. Codes and tokens are stored only as SHA-256 hashes. Single
 * use and rotation are enforced with a conditional UPDATE … RETURNING, so two
 * concurrent requests can't both win. Tested against real Postgres (PGlite) in
 * sessions.test.ts.
 */

export type TokenPair = {
	access_token: string;
	token_type: "Bearer";
	expires_in: number;
	refresh_token: string;
	refresh_expires_in: number;
};

export type GrantError = { error: "invalid_grant"; error_description: string };

/** Don't write last_used_at on every request; this resolution is enough for the device list. */
const LAST_USED_RESOLUTION_MS = 5 * 60_000;

function issue() {
	const access = newAccessToken();
	const refresh = newRefreshToken();
	const now = Date.now();
	const pair: TokenPair = {
		access_token: access,
		token_type: "Bearer",
		expires_in: ACCESS_TTL_S,
		refresh_token: refresh,
		refresh_expires_in: REFRESH_TTL_S,
	};
	return {
		pair,
		columns: {
			accessTokenHash: sha256Hex(access),
			accessExpiresAt: new Date(now + ACCESS_TTL_S * 1000),
			refreshTokenHash: sha256Hex(refresh),
			refreshExpiresAt: new Date(now + REFRESH_TTL_S * 1000),
			lastUsedAt: new Date(now),
		},
	};
}

/** Called once the signed-in user clicks Approve on /cli-auth. */
export async function createAuthCode(
	userId: string,
	input: { codeChallenge: string; redirectUri: string; deviceName: string },
): Promise<string> {
	const code = newAuthCode(input.redirectUri === OOB_REDIRECT_URI);
	await db.insert(cliAuthCode).values({
		codeHash: sha256Hex(code),
		userId,
		codeChallenge: input.codeChallenge,
		redirectUri: input.redirectUri,
		deviceName: cleanDeviceName(input.deviceName),
		expiresAt: new Date(Date.now() + CODE_TTL_MS),
	});
	return code;
}

/** authorization_code grant. The code is used up even when PKCE then fails. */
export async function exchangeCode(input: {
	code: string;
	codeVerifier: string;
	redirectUri: string;
}): Promise<TokenPair | GrantError> {
	const [row] = await db
		.update(cliAuthCode)
		.set({ usedAt: new Date() })
		.where(
			and(
				eq(cliAuthCode.codeHash, sha256Hex(normalizeAuthCode(input.code))),
				isNull(cliAuthCode.usedAt),
				gt(cliAuthCode.expiresAt, new Date()),
			),
		)
		.returning();
	if (
		!row ||
		row.redirectUri !== input.redirectUri ||
		!verifyPkce(input.codeVerifier, row.codeChallenge)
	) {
		return {
			error: "invalid_grant",
			error_description: "The code is invalid, expired or already used.",
		};
	}
	const t = issue();
	await db
		.insert(cliSession)
		.values({ userId: row.userId, deviceName: row.deviceName, ...t.columns });
	return t.pair;
}

/** refresh_token grant with rotation: the presented refresh token stops working. */
export async function refreshSession(refreshToken: string): Promise<TokenPair | GrantError> {
	const t = issue();
	const [row] = await db
		.update(cliSession)
		.set(t.columns)
		.where(
			and(
				eq(cliSession.refreshTokenHash, sha256Hex(refreshToken)),
				isNull(cliSession.revokedAt),
				gt(cliSession.refreshExpiresAt, new Date()),
			),
		)
		.returning({ id: cliSession.id });
	if (!row) {
		return {
			error: "invalid_grant",
			error_description: `Sign-in expired or was revoked. Run: ${CLI_NAME} login`,
		};
	}
	return t.pair;
}

/** `<cli> logout`: ends the device's session. Unknown tokens are ignored (RFC 7009). */
export async function revokeByRefreshToken(refreshToken: string): Promise<void> {
	await db
		.update(cliSession)
		.set({ revokedAt: new Date() })
		.where(
			and(eq(cliSession.refreshTokenHash, sha256Hex(refreshToken)), isNull(cliSession.revokedAt)),
		);
}

export type CliUser = {
	id: string;
	name: string;
	email: string;
	sessionId: string;
	twoFactorEnabled: boolean;
};

/** The access token's owner, or null if the token is unknown, expired or signed out. */
export async function authenticateAccessToken(token: string): Promise<CliUser | null> {
	const [row] = await db
		.select({
			sessionId: cliSession.id,
			lastUsedAt: cliSession.lastUsedAt,
			id: user.id,
			name: user.name,
			email: user.email,
			twoFactorEnabled: user.twoFactorEnabled,
		})
		.from(cliSession)
		.innerJoin(user, eq(user.id, cliSession.userId))
		.where(
			and(
				eq(cliSession.accessTokenHash, sha256Hex(token)),
				isNull(cliSession.revokedAt),
				gt(cliSession.accessExpiresAt, new Date()),
			),
		)
		.limit(1);
	if (!row) return null;
	if (!row.lastUsedAt || Date.now() - row.lastUsedAt.getTime() > LAST_USED_RESOLUTION_MS) {
		await db
			.update(cliSession)
			.set({ lastUsedAt: new Date() })
			.where(eq(cliSession.id, row.sessionId));
	}
	return {
		id: row.id,
		name: row.name,
		email: row.email,
		sessionId: row.sessionId,
		twoFactorEnabled: row.twoFactorEnabled === true,
	};
}

/** The user's signed-in devices, most recently used first. */
export async function listCliSessions(userId: string) {
	return db
		.select({
			id: cliSession.id,
			deviceName: cliSession.deviceName,
			createdAt: cliSession.createdAt,
			lastUsedAt: cliSession.lastUsedAt,
		})
		.from(cliSession)
		.where(
			ownedBy(
				cliSession.userId,
				userId,
				isNull(cliSession.revokedAt),
				gt(cliSession.refreshExpiresAt, new Date()),
			),
		)
		.orderBy(desc(cliSession.lastUsedAt));
}

/** Signs one device out. Only the device's own user can; returns false otherwise. */
export async function signOutCliSession(userId: string, id: string): Promise<boolean> {
	const rows = await db
		.update(cliSession)
		.set({ revokedAt: new Date() })
		.where(ownedBy(cliSession.userId, userId, eq(cliSession.id, id), isNull(cliSession.revokedAt)))
		.returning({ id: cliSession.id });
	return rows.length > 0;
}
