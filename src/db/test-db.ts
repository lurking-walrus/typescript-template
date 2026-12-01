import { resolve } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import * as schema from "./schema";

/**
 * A throwaway in-memory Postgres (PGlite) with every migration in drizzle/
 * applied, for tests that need real SQL: conditional updates, unique
 * constraints, joins. No server or DATABASE_URL needed, so it runs in CI.
 *
 *   const testDb = vi.hoisted(() => ({ db: undefined as unknown as TestDb }));
 *   vi.mock("@/db", () => testDb);
 *   beforeAll(async () => { testDb.db = await createTestDb(); });
 */
export type TestDb = NodePgDatabase<typeof schema>;

export async function createTestDb(): Promise<TestDb> {
	const db = drizzle({ client: new PGlite(), schema });
	await migrate(db, { migrationsFolder: resolve(__dirname, "../../drizzle") });
	// Same query API as the app's drivers; typed like src/db/index.ts.
	return db as unknown as TestDb;
}

/** Inserts a user row and returns its id. */
export async function insertUser(db: TestDb, email: string): Promise<string> {
	const id = crypto.randomUUID();
	await db.insert(schema.user).values({ id, name: email.split("@")[0] ?? "user", email });
	return id;
}
