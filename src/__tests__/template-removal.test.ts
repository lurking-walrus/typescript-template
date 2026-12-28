import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { delimiter, dirname, join, resolve } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import packageJson from "../../package.json";
import { copyOfTemplate } from "./template-scripts";

/**
 * The template's removal scripts must leave a project whose own tests pass, or an
 * app's first pull request is red. Each case runs a script on a copy and then the
 * copy's unit tests. Skipped in apps made from the template.
 */

const dirs: string[] = [];
afterAll(() => {
	for (const dir of dirs) rmSync(dirname(dir), { recursive: true, force: true });
});

function testsPassAfter(args: string[], { stubPnpm = false, exclude = [] as string[] } = {}) {
	const dir = copyOfTemplate("removal-");
	dirs.push(dir);
	let path = process.env.PATH;
	if (stubPnpm) {
		// remove-mobile.sh runs `pnpm install`, which would rewrite the node_modules
		// the copy borrows from this checkout. This `pnpm` skips the install and
		// still runs `pnpm exec`, which the script uses to format what it edited.
		const bin = join(dirname(dir), "bin");
		mkdirSync(bin);
		writeFileSync(
			join(bin, "pnpm"),
			'#!/bin/sh\n[ "$1" = exec ] || exit 0\ncmd=$2\nshift 2\nexec "node_modules/.bin/$cmd" "$@"\n',
		);
		chmodSync(join(bin, "pnpm"), 0o755);
		path = `${bin}${delimiter}${path}`;
	}
	execFileSync("bash", args, {
		cwd: dir,
		encoding: "utf8",
		env: { ...process.env, DATABASE_URL: "", PATH: path },
	});

	// This file is left out, or each copy would copy itself again.
	const skipped = ["src/__tests__/template-removal.test.ts", ...exclude];
	const run = spawnSync(
		process.execPath,
		[
			resolve("node_modules/vitest/vitest.mjs"),
			"run",
			...skipped.flatMap((file) => ["--exclude", file]),
		],
		{ cwd: dir, encoding: "utf8" },
	);
	expect(run.status, run.stdout + run.stderr).toBe(0);
}

describe.skipIf(packageJson.name !== "typescript-template")("after a removal script", () => {
	it("pnpm cli:remove leaves passing tests", () => {
		testsPassAfter(["scripts/remove-cli.sh"]);
	}, 120_000);

	it("pnpm mobile:remove leaves passing tests", () => {
		testsPassAfter(["scripts/remove-mobile.sh"], { stubPnpm: true });
	}, 120_000);

	it("rename-app.sh --no-cli leaves passing tests", () => {
		// legal.test.ts is meant to fail in a renamed app until its company details are filled in.
		testsPassAfter(["scripts/rename-app.sh", "acme-notes", "--no-cli"], {
			exclude: ["src/__tests__/legal.test.ts"],
		});
	}, 120_000);
});
