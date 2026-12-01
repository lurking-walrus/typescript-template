import { eq } from "drizzle-orm";
import { z } from "zod/v4";
import { db } from "@/db";
import { user } from "@/db/schema";

/**
 * Command functions: the one place a feature's reads and writes live. The web
 * app's server actions and the `/api/v1` routes (used by the CLI and its MCP
 * tools) both call these, so validation and ownership checks are shared
 * (ADR-0027). Every function takes the acting user's id first and never trusts
 * an id from the input to say who is acting.
 */

export type Profile = { id: string; name: string; email: string; emailVerified: boolean };

export async function getProfile(userId: string): Promise<Profile | null> {
	const [row] = await db
		.select({
			id: user.id,
			name: user.name,
			email: user.email,
			emailVerified: user.emailVerified,
		})
		.from(user)
		.where(eq(user.id, userId))
		.limit(1);
	return row ?? null;
}

export const updateProfileSchema = z.object({
	name: z.string().trim().min(1, "Enter a name.").max(100, "Use at most 100 characters."),
});

export async function updateProfile(
	userId: string,
	input: z.output<typeof updateProfileSchema>,
): Promise<Profile | null> {
	await db.update(user).set({ name: input.name, updatedAt: new Date() }).where(eq(user.id, userId));
	return getProfile(userId);
}
