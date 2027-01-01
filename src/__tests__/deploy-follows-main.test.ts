import { execFileSync, spawnSync } from "node:child_process";
import {
	chmodSync,
	cpSync,
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

const CALLER = ".github/workflows/deploy-follows-main.yml";
const SOURCE = "templates/workflows/deploy-follows-main.yml";
const read = (path: string) => readFileSync(resolve(path), "utf8");

describe("one trigger path to a deploy", () => {
	it("starts deploy.yml by dispatch only", () => {
		const triggers = /^on:\n((?: .*\n|\n)*)/m.exec(read(".github/workflows/deploy.yml"))?.[1];
		expect(triggers?.match(/^ {2}\w+/gm)).toEqual(["  workflow_dispatch"]);
	});

	it("ships a pinned caller that targets it", () => {
		const caller = read(SOURCE);
		expect(caller).toMatch(/uses: .+\/deploy-follows-main\.yml@[0-9a-f]{40} /);
		expect(caller).toContain(`targets: '[{"workflow": "deploy.yml"}]'`);
		expect(caller).toMatch(/push:\n {4}branches:\n {6}- main\n/);
	});
});

// A git hook exports GIT_DIR and friends, which would point git at this checkout.
const cleanEnv = { ...process.env };
for (const name of Object.keys(cleanEnv)) {
	if (name.startsWith("GIT_")) delete cleanEnv[name];
}

const dirs: string[] = [];
afterEach(() => {
	for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** A checkout with the scripts and the caller, and a `gh` that answers from STUB_REPO. */
function checkout(origin: string) {
	const dir = mkdtempSync(join(tmpdir(), "follows-main-"));
	dirs.push(dir);
	for (const path of ["scripts", "templates", ".github/rulesets"]) {
		cpSync(resolve(path), join(dir, path), { recursive: true });
	}
	mkdirSync(join(dir, ".github/workflows"));
	mkdirSync(join(dir, "bin"));
	writeFileSync(
		join(dir, "bin/gh"),
		`#!/usr/bin/env bash
case "$*" in
*rulesets*) ;;
"api repos/"*) [ -n "$STUB_REPO" ] || exit 1; echo "$STUB_REPO" ;;
*) exit 1 ;;
esac
`,
	);
	chmodSync(join(dir, "bin/gh"), 0o755);
	execFileSync("git", ["init", "-q", dir], { env: cleanEnv });
	execFileSync("git", ["-C", dir, "remote", "add", "origin", origin], { env: cleanEnv });
	return dir;
}

function run(dir: string, script: string, stubRepo: string) {
	return spawnSync("bash", [join(dir, "scripts", script), "Lurking-Walrus/app"], {
		encoding: "utf8",
		env: {
			...cleanEnv,
			STUB_REPO: stubRepo,
			PATH: `${join(dir, "bin")}${delimiter}${process.env.PATH}`,
		},
	});
}

const ORIGIN = "git@github.com:lurking-walrus/app.git";

describe("add-deploy-follows-main.sh", () => {
	it.each(["add-deploy-follows-main.sh", "setup-branch-protection.sh"])(
		"%s adds the caller to a private org app",
		(script) => {
			const dir = checkout(ORIGIN);
			const result = run(dir, script, "true Lurking-Walrus");
			expect(result.status, result.stderr).toBe(0);
			expect(readFileSync(join(dir, CALLER), "utf8")).toBe(read(SOURCE));
		},
	);

	it.each([
		["a public repository", "false lurking-walrus"],
		["another owner", "true someone"],
	])("adds nothing to %s", (_case, stubRepo) => {
		const dir = checkout(ORIGIN);
		expect(run(dir, "add-deploy-follows-main.sh", stubRepo).status).toBe(0);
		expect(existsSync(join(dir, CALLER))).toBe(false);
	});

	it("fails when the checkout is another repository", () => {
		const dir = checkout("https://github.com/lurking-walrus/typescript-template");
		expect(run(dir, "add-deploy-follows-main.sh", "true lurking-walrus").status).toBe(1);
		expect(existsSync(join(dir, CALLER))).toBe(false);
	});

	it("fails when the repository cannot be read", () => {
		const dir = checkout(ORIGIN);
		expect(run(dir, "add-deploy-follows-main.sh", "").status).not.toBe(0);
		expect(existsSync(join(dir, CALLER))).toBe(false);
	});

	it("leaves an existing caller alone", () => {
		const dir = checkout(ORIGIN);
		writeFileSync(join(dir, CALLER), "own pin\n");
		expect(run(dir, "add-deploy-follows-main.sh", "true lurking-walrus").status).toBe(0);
		expect(readFileSync(join(dir, CALLER), "utf8")).toBe("own pin\n");
	});
});
