import { readdirSync, readFileSync } from "node:fs";
import { generateDrizzleJson, generateMigration } from "drizzle-kit/api";
import { describe, expect, it } from "vitest";
import * as schema from "@/db/schema";

/**
 * Some tables come from packages (@kornorg/billing, @kornorg/email), so a version bump can
 * change one without src/db/schema.ts changing. This fails until a migration is committed.
 */
describe("the schema and drizzle/", () => {
	it("has a migration for every table and column", async () => {
		const snapshots = readdirSync("drizzle/meta").filter((f) => f.endsWith("_snapshot.json"));
		const latest = JSON.parse(readFileSync(`drizzle/meta/${snapshots.sort().at(-1)}`, "utf8"));
		const now = generateDrizzleJson(schema, latest.id);
		expect(await generateMigration(latest, now)).toEqual([]);
	});
});
