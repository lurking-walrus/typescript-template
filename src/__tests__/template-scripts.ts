import { cpSync, mkdtempSync, realpathSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const SKIP = new Set([
	".git",
	"node_modules",
	".next",
	".sst",
	"mobile",
	"public",
	"test-results",
	"playwright-report",
]);

/**
 * A copy of this checkout to run a one-way template script (remove-cli.sh,
 * rename-app.sh) against. node_modules is linked, not copied, so tools such as
 * drizzle-kit, Biome and tsc run in the copy.
 */
export function copyOfTemplate(prefix: string): string {
	const dir = join(realpathSync(mkdtempSync(join(tmpdir(), prefix))), "app");
	const root = resolve(".");
	cpSync(root, dir, {
		recursive: true,
		filter: (src) => {
			const rel = src.slice(root.length + 1);
			return !SKIP.has(rel.split("/")[0] ?? "");
		},
	});
	symlinkSync(join(root, "node_modules"), join(dir, "node_modules"));
	// `pnpm exec` in the copy would first check its dependencies and install through
	// that link, rewriting this checkout's node_modules. `pnpm test` turns the check
	// off for its children; this does the same for a direct Vitest run.
	process.env.pnpm_config_verify_deps_before_run = "false";
	return dir;
}
