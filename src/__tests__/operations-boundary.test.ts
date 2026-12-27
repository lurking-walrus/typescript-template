import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { registryProblems } from "@/lib/operations/testing";

vi.mock("@/db", () => ({ db: {} }));
vi.mock("@/env", () => ({ env: {} }));

/**
 * What keeps operations callable from anywhere (ADR-0032): the generic folder stays generic, so
 * it can become a package, and nothing an operation imports needs Next.js or the CLI.
 */

const ROOT = process.cwd();
const GENERIC = join(ROOT, "src/lib/operations");

function importsOf(file: string): string[] {
	const source = readFileSync(file, "utf8");
	const patterns = [
		/^\s*(?:import|export)\s(?:[^"';]*?\sfrom\s+)?["']([^"']+)["']/gm,
		/\b(?:import|require)\(\s*["']([^"']+)["']/g,
	];
	return patterns.flatMap((p) => [...source.matchAll(p)].map((m) => m[1] ?? ""));
}

/** The file a specifier names in this project, or null for a package. */
function resolveLocal(from: string, specifier: string): string | null {
	const base = specifier.startsWith("@/")
		? join(ROOT, "src", specifier.slice(2))
		: specifier.startsWith(".")
			? resolve(dirname(from), specifier)
			: null;
	if (!base) return null;
	const file = [base, `${base}.ts`, `${base}.tsx`, join(base, "index.ts")].find(
		(f) => /\.tsx?$/.test(f) && existsSync(f),
	);
	if (!file) throw new Error(`can't resolve ${specifier} from ${from}`);
	return file;
}

/** Every file reachable from `entry`, and every package they import. */
function reach(entry: string) {
	const files = new Set<string>();
	const packages = new Set<string>();
	const queue = [entry];
	for (let file = queue.pop(); file; file = queue.pop()) {
		if (files.has(file)) continue;
		files.add(file);
		for (const specifier of importsOf(file)) {
			const local = resolveLocal(file, specifier);
			if (local) queue.push(local);
			else packages.add(specifier);
		}
	}
	return { files: [...files].map((f) => relative(ROOT, f)), packages: [...packages] };
}

describe("operation boundaries", () => {
	it("src/lib/operations imports only zod and itself", () => {
		const outside = readdirSync(GENERIC)
			.filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts"))
			.flatMap((f) =>
				importsOf(join(GENERIC, f))
					.filter((s) => s !== "zod/v4" && !/^\.\/[\w-]+$/.test(s))
					.map((s) => `${f}: ${s}`),
			);
		expect(outside).toEqual([]);
	});

	it("no operation reaches Next.js or the CLI's code", () => {
		const { files, packages } = reach(join(ROOT, "src/operations/registry.ts"));
		// The walk works: it got through the operations to the database.
		expect(files).toContain("src/lib/profile/operations.ts");
		expect(files).toContain("src/db/schema.ts");
		expect(packages).toContain("drizzle-orm");
		expect(packages.filter((p) => /^(next|next-safe-action|react)(\/|$)/.test(p))).toEqual([]);
		expect(files.filter((f) => f.startsWith("src/lib/cli/"))).toEqual([]);
	});

	it("every operation can be published", async () => {
		const { registry } = await import("@/operations/registry");
		expect(registryProblems(registry)).toEqual([]);
	});
});
