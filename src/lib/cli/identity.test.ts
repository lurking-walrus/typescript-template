import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { CLI_ENV_PREFIX, CLI_NAME, CLI_TARGETS, cliBinaryName } from "./identity";

/** The Go client and the server must agree on these; rename-app.sh changes both. */
describe("CLI identity", () => {
	const go = readFileSync("cli/identity.go", "utf8");

	it("has the same name in Go and TypeScript", () => {
		expect(go).toMatch(new RegExp(`cliName\\s*=\\s*"${CLI_NAME}"`));
	});

	// cli/identity_test.go checks that `update` asks for the same names.
	it("names the builds the way the build script does", () => {
		const build = readFileSync("scripts/build-cli.sh", "utf8");
		for (const { os, arch } of CLI_TARGETS) expect(build).toContain(`${os}/${arch}`);
		expect(build).toContain('file="$NAME-$goos-$goarch.bin"');
		expect(build).toContain('file="$NAME-$goos-$goarch.exe"');
		expect(cliBinaryName("windows", "arm64")).toBe(`${CLI_NAME}-windows-arm64.exe`);
		expect(cliBinaryName("darwin", "arm64")).toBe(`${CLI_NAME}-darwin-arm64.bin`);
	});

	it("derives an environment variable prefix", () => {
		expect(CLI_ENV_PREFIX).toMatch(/^[A-Z0-9_]+$/);
	});
});
