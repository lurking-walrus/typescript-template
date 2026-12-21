import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { account } from "@/db/schema";

/**
 * Whether the account has an email-and-password login. Two-factor steps ask for the
 * password only then; an account made with Google or Apple has none (ADR-0030).
 */
export async function hasPasswordLogin(userId: string): Promise<boolean> {
	const [row] = await db
		.select({ id: account.id })
		.from(account)
		.where(and(eq(account.userId, userId), eq(account.providerId, "credential")))
		.limit(1);
	return Boolean(row);
}
