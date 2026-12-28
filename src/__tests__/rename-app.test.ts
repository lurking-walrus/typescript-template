import { execFileSync } from "node:child_process";
import { readFileSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { copyOfTemplate } from "./template-scripts";

/** scripts/rename-app.sh: the copy takes the app's name. `pnpm cli:remove` cuts the CLI parts. */

const dirs: string[] = [];
const rename = (...args: string[]) => {
	const dir = copyOfTemplate("rename-app-");
	dirs.push(dir);
	execFileSync("bash", ["scripts/rename-app.sh", ...args], { cwd: dir, encoding: "utf8" });
	return (file: string) => readFileSync(join(dir, file), "utf8");
};

afterAll(() => {
	for (const dir of dirs) rmSync(dirname(dir), { recursive: true, force: true });
});

describe("rename-app.sh", () => {
	it("gives the app its new name everywhere", () => {
		const read = rename("acme-notes");
		// cli:begin
		expect(read("cli/identity.go")).toMatch(/cliName\s+= "acme-notes"/);
		expect(read("cli/identity.go")).toMatch(/appTitle\s+= "Acme Notes"/);
		expect(read("src/lib/cli/identity.ts")).toContain('export const CLI_NAME = "acme-notes";');
		// cli:end
		expect(JSON.parse(read("package.json")).name).toBe("acme-notes");
		// Billing's name for this app, and the name its email shows, must not be the template's.
		expect(read("src/lib/app-identity.ts")).toContain('export const BILLING_APP = "acme-notes";');
		expect(read("src/lib/app-identity.ts")).toContain('export const APP_TITLE = "Acme Notes";');
		expect(read("src/lib/app-identity.ts")).toContain("OWNS_UNTAGGED_CUSTOMERS = false;");
	}, 60_000);
	// cli:begin

	it("removes the CLI with --no-cli", () => {
		const read = rename("acme-notes", "--no-cli");
		expect(() => read("cli/identity.go")).toThrow();
		expect(JSON.parse(read("package.json")).scripts["cli:build"]).toBeUndefined();
		expect(() => read("src/lib/cli/identity.ts")).toThrow();
	}, 120_000);
	// cli:end
});
