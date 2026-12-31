import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import packageJson from "../../package.json";

/**
 * sst.config.ts run against stand-ins for SST's globals: what the app's function is allowed
 * to do, without credentials or a deploy.
 */
type Args = {
	permissions?: unknown;
	server?: { architecture?: string };
	architecture?: string;
	environment?: Record<string, unknown>;
};
type Config = {
	app: (input: { stage?: string }) => {
		providers: { aws: { defaultTags: { tags: Record<string, string> } } };
	};
	run: () => Promise<unknown>;
};

async function load(): Promise<Config> {
	vi.stubGlobal("$config", (config: unknown) => config);
	// Not a literal path, so the type check doesn't follow it into SST's generated sources.
	const path = join(process.cwd(), "sst.config.ts");
	return (await import(/* @vite-ignore */ path)).default;
}

async function deploy(emailFrom: string, stage = "production") {
	let site: Args = {};
	let onFunction: ((args: Args) => void) | undefined;
	class Fn {}
	vi.stubEnv("EMAIL_FROM", emailFrom);
	vi.stubGlobal("$app", { name: "app", stage });
	vi.stubGlobal("$util", { secret: (value: string) => ({ secret: value }) });
	vi.stubGlobal("$dev", false);
	vi.stubGlobal("$interpolate", String.raw);
	vi.stubGlobal("$transform", (type: unknown, transform: (args: Args) => void) => {
		if (type === Fn) onFunction = transform;
	});
	vi.stubGlobal("aws", { getCallerIdentityOutput: () => ({ accountId: "123456789012" }) });
	vi.stubGlobal("sst", {
		Secret: class {
			value = "secret";
		},
		cloudflare: { dns: () => ({}) },
		aws: {
			Function: Fn,
			Nextjs: class {
				url = "https://app.test";
				constructor(_name: string, args: Args) {
					site = args;
				}
			},
		},
	});
	await (await load()).run();
	return { site, onFunction };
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
			expect((await deploy(from)).site.permissions).toEqual([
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

	it.each([
		["production", "active"],
		["pr-1", "ephemeral"],
	])("tags every resource of the %s stage", async (stage, lifecycle) => {
		const config = await load();
		expect(config.app({ stage }).providers.aws.defaultTags.tags).toEqual({
			// sst.config.ts repeats the name, and scripts/rename-app.sh rewrites both.
			Application: packageJson.name,
			Environment: stage,
			Owner: "lurking-walrus",
			ManagedBy: "sst",
			Lifecycle: lifecycle,
		});
	});

	it("asks for arm64 for the server function and every other function", async () => {
		const { site, onFunction } = await deploy("noreply@acme.app");
		expect(site.server?.architecture).toBe("arm64");
		const other: Args = {};
		onFunction?.(other);
		expect(other.architecture).toBe("arm64");
	});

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

	it("passes both Google pairs, secrets marked as secrets", async () => {
		vi.stubEnv("GOOGLE_CLIENT_ID", "own-id");
		vi.stubEnv("GOOGLE_CLIENT_SECRET", "own-secret");
		vi.stubEnv("GOOGLE_SHARED_CLIENT_ID", "shared-id");
		vi.stubEnv("GOOGLE_SHARED_CLIENT_SECRET", "shared-secret");
		expect((await deploy("noreply@acme.app")).site.environment).toMatchObject({
			GOOGLE_CLIENT_ID: "own-id",
			GOOGLE_CLIENT_SECRET: { secret: "own-secret" },
			GOOGLE_SHARED_CLIENT_ID: "shared-id",
			GOOGLE_SHARED_CLIENT_SECRET: { secret: "shared-secret" },
		});
		expect((await deploy("noreply@acme.app", "pr-1")).site.environment).toMatchObject({
			GOOGLE_SHARED_CLIENT_ID: "",
			GOOGLE_SHARED_CLIENT_SECRET: "",
		});
	});

	it("deploys with Google off while no credentials exist", async () => {
		for (const name of ["CLIENT_ID", "CLIENT_SECRET", "SHARED_CLIENT_ID", "SHARED_CLIENT_SECRET"]) {
			vi.stubEnv(`GOOGLE_${name}`, "");
		}
		expect((await deploy("noreply@acme.app")).site.environment).toMatchObject({
			GOOGLE_CLIENT_ID: "",
			GOOGLE_CLIENT_SECRET: "",
			GOOGLE_SHARED_CLIENT_ID: "",
			GOOGLE_SHARED_CLIENT_SECRET: "",
		});
	});
});
