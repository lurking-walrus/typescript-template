/**
 * The user fields better-auth knows beyond its own, for src/lib/auth.ts and the auth tests
 * alike, so a test never runs a looser user model than production.
 *
 * `role` is `input: false`: better-auth refuses it on sign-up and on /update-user, so no one
 * can make themselves an admin. It changes only through `pnpm user:role` (ADR-0031).
 */
export const USER_ADDITIONAL_FIELDS = {
	legalAcceptedVersion: { type: "string", required: false, input: true },
	legalAcceptedAt: { type: "date", required: false, input: true },
	role: { type: "string", required: false, input: false, defaultValue: "user" },
} as const;
