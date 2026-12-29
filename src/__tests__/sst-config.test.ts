import { readFileSync } from "node:fs";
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

// Names Lambda sets itself and refuses in a function's configuration:
// https://docs.aws.amazon.com/lambda/latest/dg/configuration-envvars.html#configuration-envvars-runtime
const LAMBDA_RESERVED = [
	"_HANDLER",
	"_X_AMZN_TRACE_ID",
	"AWS_ACCESS_KEY",
	"AWS_ACCESS_KEY_ID",
	"AWS_DEFAULT_REGION",
	"AWS_EXECUTION_ENV",
	"AWS_LAMBDA_FUNCTION_MEMORY_SIZE",
	"AWS_LAMBDA_FUNCTION_NAME",
	"AWS_LAMBDA_FUNCTION_VERSION",
	"AWS_LAMBDA_INITIALIZATION_TYPE",
	"AWS_LAMBDA_LOG_GROUP_NAME",
	"AWS_LAMBDA_LOG_STREAM_NAME",
	"AWS_LAMBDA_MAX_CONCURRENCY",
	"AWS_LAMBDA_METADATA_API",
	"AWS_LAMBDA_METADATA_TOKEN",
	"AWS_LAMBDA_RUNTIME_API",
	"AWS_REGION",
	"AWS_SECRET_ACCESS_KEY",
	"AWS_SESSION_TOKEN",
	"LAMBDA_RUNTIME_DIR",
	"LAMBDA_TASK_ROOT",
];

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

	// Read as text, so a function added later is covered too. A deploy is the first thing
	// that would otherwise reject one of these.
	it("sets no environment variable that Lambda reserves", () => {
		const source = readFileSync(join(process.cwd(), "sst.config.ts"), "utf8");
		// An object key, `NAME:`, or an assignment, `.NAME =`.
		const set = LAMBDA_RESERVED.filter((name) =>
			new RegExp(`(?:^|[{,.])\\s*["']?${name}["']?\\s*(?::|=(?!=))`, "m").test(source),
		);
		expect(set).toEqual([]);
	});

	it("stops a deploy with no sender", async () => {
		await expect(deploy("")).rejects.toThrow("EMAIL_FROM");
	});
});
