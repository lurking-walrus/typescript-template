import { count } from "drizzle-orm";
import type { db as appDb } from "@/db";
import { user } from "@/db/schema";

type Database = typeof appDb;

/**
 * Whether anyone may sign up without an invitation (typescript-template#161). Off by default
 * (`NEXT_PUBLIC_SIGNUP_ENABLED`). With it off, a brand-new install still lets its first
 * account sign up, so the owner can always get in; after that, only invitations do.
 */
export function publicSignupOpen(options: {
	enabled: boolean;
	database: Database | (() => Database);
}) {
	return async (): Promise<boolean> => {
		if (options.enabled) return true;
		const database = typeof options.database === "function" ? options.database() : options.database;
		const rows = await database.select({ n: count() }).from(user);
		return Number(rows[0]?.n ?? 0) === 0;
	};
}
