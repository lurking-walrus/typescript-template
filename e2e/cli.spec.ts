import { type ChildProcessWithoutNullStreams, execFileSync, spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { signUp } from "./helpers";

/**
 * `<cli> login` end to end: build the real CLI, run its login against the dev
 * server, sign up and approve in the browser, and check the CLI is signed in.
 * Then sign the device out from Settings → Command line and check the CLI is
 * refused. Needs Go (`pnpm cli:test` needs it too) and a local DB.
 */

const name = /cliName\s*=\s*"([^"]+)"/.exec(readFileSync("cli/identity.go", "utf8"))?.[1] ?? "";
const envPrefix = name.toUpperCase().replace(/[^A-Z0-9]/g, "_");

let work: string;
let bin: string;

test.beforeAll(() => {
	work = mkdtempSync(join(tmpdir(), "cli-e2e-"));
	bin = join(work, name);
	execFileSync("go", ["build", "-o", bin, "."], { cwd: "cli", stdio: "inherit" });
});

test.afterAll(() => {
	rmSync(work, { recursive: true, force: true });
});

function cliEnv() {
	return {
		...process.env,
		// "Open" the browser with a command that does nothing; Playwright's
		// browser follows the link the CLI prints instead.
		BROWSER: "true",
		[`${envPrefix}_CONFIG_DIR`]: join(work, "config"),
	};
}

function cli(baseURL: string, ...args: string[]) {
	try {
		const stdout = execFileSync(bin, ["--url", baseURL, ...args, "--json"], {
			env: cliEnv(),
			encoding: "utf8",
			stdio: ["ignore", "pipe", "pipe"],
		});
		return { code: 0, json: JSON.parse(stdout) };
	} catch (err) {
		const e = err as { status: number; stderr: string };
		return { code: e.status, json: JSON.parse(e.stderr) };
	}
}

function waitForApprovalUrl(proc: ChildProcessWithoutNullStreams): Promise<string> {
	return new Promise((resolve, reject) => {
		let stderr = "";
		proc.stderr.on("data", (chunk) => {
			stderr += chunk;
			const m = /(http\S+\/cli-auth\?\S+)/.exec(stderr);
			if (m?.[1]) resolve(m[1]);
		});
		proc.on("exit", (code) => reject(new Error(`login exited ${code} early:\n${stderr}`)));
	});
}

test("CLI login through the browser, then sign the device out", async ({ page, baseURL }) => {
	test.setTimeout(120_000);
	const base = baseURL ?? "";
	const login = spawn(bin, ["--url", base, "login", "--device", "E2E device", "--json"], {
		env: cliEnv(),
	});
	let stdout = "";
	login.stdout.on("data", (chunk) => {
		stdout += chunk;
	});
	const exited = new Promise<number | null>((resolve) => login.on("exit", resolve));

	// The CLI prints the approval link; a signed-out visitor is sent to sign in.
	await page.goto(await waitForApprovalUrl(login));
	await expect(page).toHaveURL(/\/sign-in\?next=%2Fcli-auth/);

	// New here: sign up instead, and land back on the approval page.
	await page.getByRole("link", { name: "Sign up" }).click();
	const email = `e2e-cli-${Date.now()}@example.com`;
	const password = "correct horse battery staple";
	await page.getByLabel("Name").fill("CLI Tester");
	await page.getByLabel("Email").fill(email);
	await page.getByLabel("Password", { exact: true }).fill(password);
	await page.getByLabel("Confirm password").fill(password);
	await page.getByRole("checkbox").check();
	await page.getByRole("button", { name: "Create account" }).click();

	await expect(page.getByRole("heading", { name: /CLI\?/ })).toBeVisible();
	await expect(page.getByText("E2E device")).toBeVisible();
	await page.getByRole("button", { name: "Approve" }).click();

	// The browser hands the code to the CLI's loopback listener.
	await expect(page.getByRole("heading", { name: "Signed in" })).toBeVisible();
	expect(await exited).toBe(0);
	const result = JSON.parse(stdout);
	expect(result).toMatchObject({ signedIn: true, device: "E2E device", user: { email } });

	// Signed in: the example resource works, reads and writes.
	expect(cli(base, "whoami").json.user.email).toBe(email);
	expect(cli(base, "me", "set-name", "Renamed by CLI").json.user.name).toBe("Renamed by CLI");

	// The web app shows that name and can change it; the CLI reads the change back.
	await page.goto("/settings/profile");
	await expect(page.getByLabel("Display name")).toHaveValue("Renamed by CLI");
	await page.getByLabel("Display name").fill("Renamed on the web");
	await page.getByRole("button", { name: "Save" }).click();
	await expect(page.getByRole("status")).toHaveText("Saved.");
	expect(cli(base, "me").json.user.name).toBe("Renamed on the web");

	// Settings → Command line lists the device; signing it out locks the CLI out.
	await page.goto("/settings/cli");
	const list = page.getByTestId("device-list");
	await expect(list.getByText("E2E device")).toBeVisible();
	await page.getByRole("button", { name: "Sign out E2E device" }).click();
	await expect(page.getByTestId("no-devices")).toBeVisible();

	const denied = cli(base, "me");
	expect(denied.code).toBe(3);
	expect(denied.json.error).toContain(`${name} login`);
});

test("CLI login with a typed code when there is no browser", async ({ page, baseURL }) => {
	test.setTimeout(120_000);
	const base = baseURL ?? "";
	await signUp(page);
	const env = { ...cliEnv(), [`${envPrefix}_CONFIG_DIR`]: join(work, "config-code") };
	const login = spawn(bin, ["--url", base, "login", "--no-browser", "--json"], { env });
	let stdout = "";
	login.stdout.on("data", (chunk) => {
		stdout += chunk;
	});
	const exited = new Promise<number | null>((resolve) => login.on("exit", resolve));

	await page.goto(await waitForApprovalUrl(login));
	await page.getByRole("button", { name: "Approve" }).click();
	const code = (await page.getByTestId("cli-code").locator("code").textContent()) ?? "";
	expect(code).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
	// Typed loosely, as a person might.
	login.stdin.write(`${code.toLowerCase().replace("-", " ")}\n`);
	login.stdin.end();

	expect(await exited).toBe(0);
	expect(JSON.parse(stdout)).toMatchObject({ signedIn: true });
});
