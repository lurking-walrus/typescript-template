/// <reference path="./.sst/platform/config.d.ts" />

/**
 * Deploy target: AWS via SST v4 + OpenNext. See docs/adr/0023-aws-sst-deploy.md,
 * and AWS-MIGRATION.md in the shared `.github` repo for the fleet-wide plan.
 *
 * NOTE ON TYPE-CHECKING: this file is excluded from `tsconfig.json`. The
 * reference above pulls in SST's *generated platform sources*, and those do not
 * compile under this repo's TypeScript 6 + `strict` + `noUncheckedIndexedAccess`
 * settings — errors in SST's own code, not in this config. Relaxing the app's
 * settings to accommodate them would cost far more than it buys, so the config
 * is validated the way SST validates it instead:
 *
 *     pnpm sst:check      # runs `sst install`, which evaluates this file
 *
 * Biome still lints and formats it (`biome.json` → `*.config.ts`).
 *
 * Shape: Lambda behind CloudFront (`sst.aws.Nextjs`), Cloudflare for DNS, and
 * 14-day CloudWatch log retention on every log group.
 *
 * ┌─ Things worth knowing before you run `sst deploy` ─────────────────────────┐
 * │ • DATABASE_URL must be a *.neon.tech host. createDb() refuses a TCP     │
 * │   `pg` pool inside Lambda: a pool per concurrent invocation exhausts       │
 * │   Neon's connection limit long before real load.                          │
 * │ • CloudWatch log retention defaults to *never expire*. Log groups          │
 * │   accumulating forever is the line item that actually shows up on the      │
 * │   bill at this traffic level, so it is set here, not "later".             │
 * │ • The ACM certificate must be in us-east-1 — CloudFront reads certs from   │
 * │   nowhere else. `sst.aws.Nextjs` handles that when `domain.dns` is set.    │
 * │ • Cold starts are the honest regression versus Vercel: at ~zero traffic    │
 * │   every visitor pays 1–3s. The mitigation is CloudFront caching static     │
 * │   and ISR responses, not provisioned concurrency (~$5/mo/app would erase   │
 * │   the entire saving).                                                     │
 * │ • Migrations do NOT run as part of this deploy. Vercel's build hook used   │
 * │   to apply them; on AWS `pnpm db:deploy` runs as an explicit step first    │
 * │   (.github/workflows/deploy.yml).                                          │
 * └───────────────────────────────────────────────────────────────────────────┘
 *
 * Secrets are `sst.Secret`, set once per stage with:
 *     npx sst secret set BetterAuthSecret "$(openssl rand -base64 32)" --stage production
 */

// Must match package.json's `name` — SST rejects top-level imports in this
// file, so it cannot be read from there. `scripts/rename-app.sh` rewrites both
// together; if you rename by hand, change both.
const APP_NAME = "typescript-template";

export default $config({
	app(input) {
		return {
			name: APP_NAME,
			// `remove` on a throwaway stage, `retain` on production — a stack delete
			// must never be able to take a data store with it.
			removal: input?.stage === "production" ? "retain" : "remove",
			protect: input?.stage === "production",
			home: "aws",
			providers: {
				aws: {
					region: "us-east-1",
					// Put on every resource that can carry tags, so costs can be split by app.
					defaultTags: {
						tags: {
							Application: APP_NAME,
							Environment: input?.stage ?? "dev",
							Owner: "lurking-walrus",
							ManagedBy: "sst",
							Lifecycle: input?.stage === "production" ? "active" : "ephemeral",
						},
					},
				},
				// DNS lives on Cloudflare (free) rather than Route 53 ($0.50/zone/mo).
				// The provider reads CLOUDFLARE_API_TOKEN, which deploy.yml fills from
				// the org's shared DNS-only secret, CLOUDFLARE_DNS_API_TOKEN. Never a
				// per-repo token (docs/setup/deployment.md).
				cloudflare: "6.19.0",
			},
		};
	},

	async run() {
		const isProduction = $app.stage === "production";

		// arm64 for every function SST creates, including the ISR ones `sst.aws.Nextjs`
		// adds itself. Its server function takes its own setting, below.
		$transform(sst.aws.Function, (args) => {
			args.architecture ??= "arm64";
		});

		/* ------------------------------- Secrets ------------------------------- */
		// Values live in SST's encrypted parameter store, never in this file.
		const databaseUrl = new sst.Secret("DatabaseUrl");
		const betterAuthSecret = new sst.Secret("BetterAuthSecret");

		/* ------------------------------- The app -------------------------------- */
		// A production server with no sender refuses to start (src/lib/email), so a deploy
		// without one stops here, before anything changes.
		const emailFrom = process.env.EMAIL_FROM;
		if (!emailFrom && !$dev) {
			throw new Error("Set EMAIL_FROM to a sender SES has verified (docs/setup/aws-ses.md).");
		}
		// `address` or `Name <address>`. IAM and the identity's ARN want the address alone.
		const sender = emailFrom?.match(/<([^<>]+)>\s*$/)?.[1] ?? emailFrom?.trim();
		const senderDomain = sender?.split("@")[1]?.toLowerCase();
		if (sender && !senderDomain) throw new Error("EMAIL_FROM holds no email address.");

		const web = new sst.aws.Nextjs("Web", {
			// SST's default (3.9.14) cannot bundle image optimization for Next.js 16.5.
			openNextVersion: "4.3.1",
			server: { architecture: "arm64" },
			domain: domainConfig(),
			// The visitor's address, for the support form's rate limit (src/lib/support).
			// Set here, over anything the visitor sent.
			edge: {
				viewerRequest: {
					injection: `event.request.headers["x-viewer-ip"] = { value: event.viewer.ip };`,
				},
			},
			// Send email as the sender, from its domain's SES identity, and nothing else.
			permissions: sender
				? [
						{
							actions: ["ses:SendEmail"],
							resources: [
								$interpolate`arn:aws:ses:us-east-1:${aws.getCallerIdentityOutput({}).accountId}:identity/${senderDomain}`,
							],
							conditions: [{ test: "StringEquals", variable: "ses:FromAddress", values: [sender] }],
						},
					]
				: [],
			environment: {
				NEXT_PUBLIC_APP_URL: appUrl(),
				// The signal that replaces VERCEL_ENV. src/lib/ai/deployment-boundary.ts
				// reads it to keep subscription-CLI models out of deployed builds
				// (ADR-0022) — without it, moving off Vercel would disarm that guard.
				DEPLOY_ENV: isProduction ? "production" : "preview",
				EMAIL_FROM: emailFrom ?? "",

				DATABASE_URL: databaseUrl.value,
				BETTER_AUTH_SECRET: betterAuthSecret.value,

				...googleEnvironment(isProduction),
			},
			transform: {
				// CloudWatch's default retention is "never expire". Setting it here,
				// on every log group SST creates, is the difference between ~$0 and a
				// slowly growing bill for logs nobody will ever read.
				server: {
					logging: { retention: "2 weeks" },
				},
			},
		});

		return {
			url: web.url,
		};
	},
});

/**
 * Google sign-in (src/lib/auth/google.ts): the app's own client, and the company's shared one.
 * The app picks a whole pair, its own first. Empty values leave the button off. The shared pair
 * goes to production only: the relay can't reach a preview stage.
 */
function googleEnvironment(isProduction: boolean) {
	const secret = (value: string | undefined) => (value ? $util.secret(value) : "");
	return {
		GOOGLE_CLIENT_ID: process.env.GOOGLE_CLIENT_ID ?? "",
		GOOGLE_CLIENT_SECRET: secret(process.env.GOOGLE_CLIENT_SECRET),
		GOOGLE_SHARED_CLIENT_ID: (isProduction && process.env.GOOGLE_SHARED_CLIENT_ID) || "",
		GOOGLE_SHARED_CLIENT_SECRET: secret(
			isProduction ? process.env.GOOGLE_SHARED_CLIENT_SECRET : undefined,
		),
	};
}

/**
 * Per-stage hostname, implementing ADR-0019 on AWS: a subdomain of one shared
 * zone by default, promoted to a dedicated apex domain when an app earns it.
 *
 * - Default:           `‹app›.$APPS_DOMAIN`
 * - Set `APP_DOMAIN`:  that apex, with `www.` redirecting to it
 *
 * Non-production stages get SST's generated CloudFront URL, so a preview stage
 * never needs a certificate or a DNS record.
 *
 * `scripts/add-app-domain.sh` did this against Vercel's API and is deprecated:
 * `sst.aws.Nextjs` provisions the us-east-1 ACM certificate and the Cloudflare
 * record itself from what this function returns.
 */
function domainConfig() {
	if ($app.stage !== "production") return undefined;

	const apex = process.env.APP_DOMAIN;
	const dns = sst.cloudflare.dns({ zone: process.env.CLOUDFLARE_ZONE_ID ?? "" });

	// `redirects` sends www to the apex; `aliases` would instead serve both,
	// splitting the canonical URL in two. Every app here wants the redirect.
	if (apex) return { name: apex, redirects: [`www.${apex}`], dns };

	return { name: sharedZoneHost(), dns };
}

function sharedZoneHost(): string {
	const zone = process.env.APPS_DOMAIN ?? "uresu.app";
	return `${$app.name}.${zone}`;
}

function appUrl(): string {
	if ($app.stage !== "production") return "http://localhost:3000";
	const apex = process.env.APP_DOMAIN;
	return `https://${apex ?? sharedZoneHost()}`;
}
