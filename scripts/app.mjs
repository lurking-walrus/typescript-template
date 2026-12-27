#!/usr/bin/env node
// Written by `app init` from @kornorg/app-tools. Do not edit.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const at = (file) => fileURLToPath(new URL(`../${file}`, import.meta.url));
const name = "@kornorg/app-tools";
let cli = at(`node_modules/${name}/dist/cli.mjs`);
if (!existsSync(cli)) cli = download();
const result = spawnSync(process.execPath, [cli, ...process.argv.slice(2)], {
	cwd: at(""),
	stdio: "inherit",
});
process.exit(result.status ?? 1);

function fail(message) {
	console.error(`scripts/app.mjs: ${message}`);
	process.exit(1);
}

/** Before `pnpm install`: the pinned release, checked against the lockfile. */
function download() {
	const pkg = JSON.parse(readFileSync(at("package.json"), "utf8"));
	const pin = pkg.dependencies?.[name] ?? pkg.devDependencies?.[name] ?? "";
	const dir = mkdtempSync(join(tmpdir(), "app-tools-"));
	process.on("exit", () => rmSync(dir, { recursive: true, force: true }));
	let tarball;
	if (pin.startsWith("file:")) {
		tarball = at(pin.slice(5));
	} else {
		if (!/^\d+\.\d+\.\d+(-[\w.]+)?$/.test(pin)) {
			fail(`package.json must pin ${name} to an exact version, not "${pin}"`);
		}
		const lock = existsSync(at("pnpm-lock.yaml")) ? readFileSync(at("pnpm-lock.yaml"), "utf8") : "";
		const entry = `'${name}@${pin}':`;
		const hashes = new Set(
			lock.split(/\r?\n/).flatMap((line, i, lines) => {
				if (line.trim() !== entry) return [];
				return /^ +resolution: \{integrity: (sha512-[\w+/=]+)[,}]/.exec(lines[i + 1] ?? "")?.[1] ?? [];
			}),
		);
		if (hashes.size !== 1) fail(`pnpm-lock.yaml has no single integrity for ${name}@${pin}`);
		const packed = spawnSync("npm", ["pack", `${name}@${pin}`, "--ignore-scripts", "--silent"], {
			cwd: dir,
			stdio: ["ignore", "ignore", "inherit"],
			shell: process.platform === "win32",
		});
		const file = readdirSync(dir).find((f) => f.endsWith(".tgz"));
		if (packed.status !== 0 || !file) fail(`could not download ${name}@${pin} with npm`);
		tarball = join(dir, file);
		const actual = createHash("sha512").update(readFileSync(tarball)).digest("base64");
		if (!hashes.has(`sha512-${actual}`)) {
			fail(`${name}@${pin} does not match the integrity in pnpm-lock.yaml. Not running it.`);
		}
	}
	if (spawnSync("tar", ["-xzf", tarball, "-C", dir], { stdio: "inherit" }).status !== 0) {
		fail("could not unpack the package");
	}
	return join(dir, "package", "dist", "cli.mjs");
}
