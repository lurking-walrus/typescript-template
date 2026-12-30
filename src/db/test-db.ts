import * as testing from "@kornorg/app-tools/test-db";
import * as schema from "./schema";

/**
 * A throwaway in-memory Postgres (PGlite) with every migration in drizzle/
 * applied, for tests that need real SQL: conditional updates, unique
 * constraints, joins. No server or DATABASE_URL needed, so it runs in CI.
 *
 *   const testDb = vi.hoisted(() => ({ db: undefined as unknown as TestDb }));
 *   vi.mock("@/db", () => testDb);
 *   setupTestDb((db) => { testDb.db = db; });
 */
export type TestDb = testing.TestDb<typeof schema>;

/**
 * Creates the database before the tests of the file or `describe` (`each`:
 * before every test) and closes it after them. Use this, not createTestDb() in
 * a beforeAll: on a busy runner that can pass Vitest's 10 second hook limit.
 */
export function setupTestDb(
	ready: (db: TestDb) => unknown,
	options: { each?: boolean; timeout?: number } = {},
): void {
	testing.setupTestDb({ schema, ...options }, ready);
}

/** The database itself, for a vi.mock factory. */
export const createTestDb = (): Promise<TestDb> => testing.createTestDb({ schema });

/** Inserts a user row and returns its id. */
export async function insertUser(db: TestDb, email: string): Promise<string> {
	const id = crypto.randomUUID();
	await db.insert(schema.user).values({ id, name: email.split("@")[0] ?? "user", email });
	return id;
}
