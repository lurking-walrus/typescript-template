import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { copyOfTemplate } from "./template-scripts";

/**
 * Runs scripts/remove-cli.sh (`pnpm cli:remove`) on a copy of the template and
 * checks that the CLI and every server piece that only serves it are gone, and
 * that what is left still lints and type-checks.
 */

let dir: string;
let output: string;
const read = (file: string) => readFileSync(join(dir, file), "utf8");

beforeAll(() => {
	dir = copyOfTemplate("remove-cli-");
	output = execFileSync("bash", ["scripts/remove-cli.sh"], {
		cwd: dir,
		encoding: "utf8",
		env: { ...process.env, DATABASE_URL: "" },
	});
}, 120_000);

afterAll(() => {
	if (dir) rmSync(dirname(dir), { recursive: true, force: true });
});

describe("remove-cli.sh", () => {
	it("deletes the CLI and its server pieces", () => {
		for (const path of [
			"cli",
			"scripts/build-cli.sh",
			"scripts/install-go.sh",
			"e2e/cli.spec.ts",
			"src/lib/cli",
			"src/lib/devices",
			"src/components/cli",
			"src/app/cli-auth",
			"src/app/api/v1",
			"src/app/install.sh",
			"src/app/install.ps1",
			"src/app/(app)/settings/cli",
		]) {
			expect(existsSync(join(dir, path)), path).toBe(false);
		}
		expect(output).toContain("The CLI is removed");
	});

	it("keeps the end-to-end suite runnable, nightly included", () => {
		for (const file of ["playwright.config.ts", ".github/workflows/e2e-nightly.yml"]) {
			expect(read(file)).not.toMatch(/cli:|E2E_SKIP_CLI|cli\.spec/);
		}
		expect(read(".github/workflows/e2e-nightly.yml")).toContain("REQUIRE_TWO_FACTOR=false");
	});

	it("keeps the rest of the app", () => {
		for (const path of [
			"src/app/api/me/route.ts",
			"src/lib/auth/session.ts",
			"src/operations/scope.ts",
			"src/lib/profile/operations.ts",
			"src/lib/profile/actions.ts",
			"scripts/remove-mobile.sh",
		]) {
			expect(existsSync(join(dir, path)), path).toBe(true);
		}
	});

	it("keeps the registry, without the devices operations", () => {
		const registry = read("src/operations/registry.ts");
		expect(registry).toMatch(/setMyName/);
		expect(registry).not.toMatch(/Device|cli:begin/);
	});

	it("removes the scripts, CI job, deploy steps and required check", () => {
		const pkg = JSON.parse(read("package.json"));
		expect(Object.keys(pkg.scripts).filter((s) => s.startsWith("cli:"))).toEqual([]);
		expect(read(".github/workflows/ci.yml")).not.toMatch(/cli:|go test/);
		// The mobile job and its check stay, unless `pnpm mobile:remove` already took them.
		const mobile = "Mobile (type check, tests)";
		const hasMobile = readFileSync(".github/workflows/ci.yml", "utf8").includes(mobile);
		expect(read(".github/workflows/ci.yml").includes(mobile)).toBe(hasMobile);
		expect(read(".github/workflows/deploy.yml")).not.toMatch(/build-cli|install-go/);
		const ruleset = JSON.parse(read(".github/rulesets/default-branch.json"));
		const checks = ruleset.rules
			.flatMap(
				(r: { parameters?: { required_status_checks?: { context: string }[] } }) =>
					r.parameters?.required_status_checks ?? [],
			)
			.map((c: { context: string }) => c.context);
		expect(checks).not.toContain("CLI (go vet, go test)");
		expect(checks.includes(mobile)).toBe(hasMobile);
	});

	it("drops the tables with a new migration", () => {
		const schema = read("src/db/schema.ts");
		expect(schema).not.toMatch(/cliSession|cliAuthCode|cli:begin/);
		const migration = readdirSync(join(dir, "drizzle")).find((f) => f.endsWith("_remove-cli.sql"));
		expect(migration).toBeDefined();
		const sql = read(`drizzle/${migration}`);
		expect(sql).toContain('DROP TABLE "cli_session"');
		expect(sql).toContain('DROP TABLE "cli_auth_code"');
		// The Destructive migration check fails that migration without the label.
		expect(output).toContain("destructive-migration label");
	});

	it("removes the dashboard link without leaving an unused import", () => {
		const page = read("src/app/(app)/dashboard/page.tsx");
		expect(page).not.toMatch(/settings\/cli|cli:begin/);
		// The Security link (ADR-0030) still uses Link, so its import stays.
		expect(page).toMatch(/settings\/security/);
	});

	it("stops Dependabot watching the deleted Go module", () => {
		const dependabot = read(".github/dependabot.yml");
		expect(dependabot).not.toMatch(/gomod|cli-kit|cli:begin/);
		expect(dependabot).toContain('package-ecosystem: "github-actions"');
	});

	it("leaves a project that passes Biome and the type check", () => {
		const biome = spawnSync("pnpm", ["exec", "biome", "check", "--error-on-warnings", "."], {
			cwd: dir,
			encoding: "utf8",
		});
		expect(biome.status, biome.stdout + biome.stderr).toBe(0);
		const tsc = spawnSync("pnpm", ["exec", "tsc", "--noEmit"], { cwd: dir, encoding: "utf8" });
		expect(tsc.status, tsc.stdout + tsc.stderr).toBe(0);
	}, 120_000);

	it("is safe to run again", () => {
		const again = spawnSync("bash", ["scripts/remove-cli.sh"], { cwd: dir, encoding: "utf8" });
		expect(again.status, again.stderr).toBe(0);
		// The repository's migrations plus the one remove-cli.sh generated, and no second one.
		const committed = readdirSync(join(process.cwd(), "drizzle")).filter((f) => f.endsWith(".sql"));
		expect(readdirSync(join(dir, "drizzle")).filter((f) => f.endsWith(".sql"))).toHaveLength(
			committed.length + 1,
		);
	});
});
