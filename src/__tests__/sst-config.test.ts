import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

/**
 * sst.config.ts run against stand-ins for SST's globals: what the app's function is allowed
 * to do, without credentials or a deploy.
 */
async function deploy(emailFrom: string) {
	let site: { permissions?: unknown } = {};
	vi.stubEnv("EMAIL_FROM", emailFrom);
	vi.stubGlobal("$config", (config: unknown) => config);
	vi.stubGlobal("$app", { name: "app", stage: "production" });
	vi.stubGlobal("$dev", false);
	vi.stubGlobal("$interpolate", String.raw);
	vi.stubGlobal("aws", { getCallerIdentityOutput: () => ({ accountId: "123456789012" }) });
	vi.stubGlobal("sst", {
		Secret: class {
			value = "secret";
		},
		cloudflare: { dns: () => ({}) },
		aws: {
			Nextjs: class {
				url = "https://app.test";
				constructor(_name: string, args: { permissions?: unknown }) {
					site = args;
				}
			},
		},
	});
	// Not a literal path, so the type check doesn't follow it into SST's generated sources.
	const path = join(process.cwd(), "sst.config.ts");
	const config = (await import(/* @vite-ignore */ path)).default;
	await config.run();
	return site.permissions;
}

describe("sst.config.ts", () => {
	afterEach(() => {
		vi.unstubAllEnvs();
		vi.unstubAllGlobals();
	});

	it.each(["noreply@Mail.Acme.app", "Acme Notes <noreply@Mail.Acme.app>"])(
		"lets the app send as %s from that domain's identity, and nothing else",
		async (from) => {
			expect(await deploy(from)).toEqual([
				{
					actions: ["ses:SendEmail"],
					resources: ["arn:aws:ses:us-east-1:123456789012:identity/mail.acme.app"],
					conditions: [
						{
							test: "StringEquals",
							variable: "ses:FromAddress",
							values: ["noreply@Mail.Acme.app"],
						},
					],
				},
			]);
		},
	);

	it("stops a deploy with no sender", async () => {
		await expect(deploy("")).rejects.toThrow("EMAIL_FROM");
	});
});
