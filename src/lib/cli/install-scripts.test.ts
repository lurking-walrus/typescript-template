import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { CLI_NAME } from "./identity";
import { installPs1, installSh } from "./install-scripts";

describe("install scripts", () => {
	const sh = installSh("https://app.example.com/");
	const ps1 = installPs1("https://app.example.com");

	it("point at the app's own downloads", () => {
		expect(sh).toContain("BASE_URL='https://app.example.com'");
		expect(sh).toContain(`NAME='${CLI_NAME}'`);
		expect(sh).toContain("SHA256SUMS.txt");
		expect(ps1).toContain("$baseUrl = 'https://app.example.com'");
		expect(ps1).toContain("Get-FileHash");
	});

	it("is valid POSIX sh", () => {
		const file = join(mkdtempSync(join(tmpdir(), "install-")), "install.sh");
		writeFileSync(file, sh);
		const res = spawnSync("sh", ["-n", file], { encoding: "utf8" });
		expect(res.stderr).toBe("");
		expect(res.status).toBe(0);
	});

	it("quotes a URL that contains a quote", () => {
		expect(installSh("https://a.example.com/'x")).toContain(
			`BASE_URL='https://a.example.com/'"'"'x'`,
		);
	});
});
