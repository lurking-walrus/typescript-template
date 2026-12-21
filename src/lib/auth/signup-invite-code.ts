/**
 * The shape of an invitation code, with no server imports, so the sign-up form can tidy what
 * a person typed without pulling better-auth or node:crypto into the browser bundle.
 * Ported from career-manager (its ADR-0114).
 */
export const ALPHABET = "ABCDEFGHJKMNPQRSTVWXYZ23456789";
export const CODE_LENGTH = 20;
export const GROUP = 5;

/** What a person typed or pasted, reduced to the symbols a code can contain, or null. */
export function normalizeInviteCode(input: unknown): string | null {
	if (typeof input !== "string") return null;
	const cleaned = input.toUpperCase().replace(/[^A-Z0-9]/g, "");
	if (cleaned.length !== CODE_LENGTH) return null;
	for (const ch of cleaned) if (!ALPHABET.includes(ch)) return null;
	return cleaned;
}
