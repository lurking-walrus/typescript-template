import { createEnv } from "@t3-oss/env-nextjs";
import { z } from "zod/v4";

const AUTH_SECRET_HELP =
	"Needs at least 32 characters. Make one with `openssl rand -base64 32`. " +
	"To replace one already in use, see docs/maintenance/shared-packages.md first.";

export const env = createEnv({
	server: {
		// ---- Required ----
		DATABASE_URL: z.url(),
		NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
		// better-auth signing secret, at least 32 characters (createAuth() refuses less).
		// `pnpm bootstrap` writes one; or: openssl rand -base64 32. Don't replace a short one
		// that is in use: docs/maintenance/shared-packages.md.
		BETTER_AUTH_SECRET: z.string({ error: AUTH_SECRET_HELP }).min(32, AUTH_SECRET_HELP),

		// Everyone must add an authenticator app before using the app (ADR-0030). On by
		// default; "0" makes two-factor optional (each user can still turn it on).
		REQUIRE_TWO_FACTOR: z.stringbool().default(true),

		// ---- Auth: social providers (optional — features gate on presence) ----
		// Google: the app's own client when both are set, otherwise the company's shared one
		// through the relay (src/lib/auth/google.ts). Unset both pairs and the button is gone.
		GOOGLE_CLIENT_ID: z.string().optional(),
		GOOGLE_CLIENT_SECRET: z.string().optional(),
		GOOGLE_SHARED_CLIENT_ID: z.string().optional(),
		GOOGLE_SHARED_CLIENT_SECRET: z.string().optional(),
		APPLE_CLIENT_ID: z.string().optional(),
		APPLE_CLIENT_SECRET: z.string().optional(),

		// ---- Email: AWS SES (optional — falls back to console logging in dev) ----
		AWS_REGION: z.string().optional(),
		EMAIL_FROM: z.string().optional(),

		// ---- Billing: Stripe (optional — billing is inert until set) ----
		STRIPE_SECRET_KEY: z.string().optional(),
		STRIPE_WEBHOOK_SIGNING_SECRET: z.string().optional(),

		// ---- Anti-spam: Cloudflare Turnstile (optional — free; the support form
		// verifies tokens server-side only when this is set) ----
		TURNSTILE_SECRET_KEY: z.string().optional(),

		// ---- AI (optional — the AI layer is inert until AI_MODEL is set) ----
		// "<tier>/<model>" ids — see src/lib/ai/model-id.ts and ADR-0022.
		// Subscription tiers (claude-code/*, codex/*) are LOCAL DEV ONLY.
		AI_MODEL: z.string().optional(),
		AI_MODEL_FALLBACK: z.string().optional(),
		ANTHROPIC_API_KEY: z.string().optional(),
		OPENAI_API_KEY: z.string().optional(),
		// Set automatically by Vercel in deployed builds; never set it yourself.
		// Drives the AI deployment boundary (src/lib/ai/deployment-boundary.ts).
		VERCEL_ENV: z.enum(["development", "preview", "production"]).optional(),

		// ---- Deployment ----
		// Set by the SST/AWS deploy (see sst.config.ts). Plays the role VERCEL_ENV
		// used to: it is what tells the AI deployment boundary that this build is
		// serving other people. See src/lib/ai/deployment-boundary.ts and ADR-0023.
		DEPLOY_ENV: z.enum(["development", "preview", "production"]).optional(),
	},
	client: {
		// Public base URL (used by better-auth, OAuth redirects, email links).
		NEXT_PUBLIC_APP_URL: z.url().default("http://localhost:3000"),
		// Show the Apple button only when the provider is configured.
		NEXT_PUBLIC_APPLE_ENABLED: z.stringbool().default(false),
		// Anyone may create an account. Off by default: then sign-up needs an invitation
		// (`pnpm invite:create`), except for a new install's first account
		// (`@kornorg/auth`).
		NEXT_PUBLIC_SIGNUP_ENABLED: z.stringbool().default(false),
		// Surface the AI Disclosure footer link + <AiDisclosureNotice> once this
		// app actually has an AI-facing feature. See src/app/(legal)/ai-disclosure.
		NEXT_PUBLIC_AI_FEATURES_ENABLED: z.stringbool().default(false),
		// Publishable key + a default price for the demo checkout button.
		NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY: z.string().optional(),
		NEXT_PUBLIC_STRIPE_PRICE_ID: z.string().optional(),
		// Renders the Turnstile challenge on the support form when set (pair with
		// TURNSTILE_SECRET_KEY, or tokens are never checked).
		NEXT_PUBLIC_TURNSTILE_SITE_KEY: z.string().optional(),
	},
	runtimeEnv: {
		DATABASE_URL: process.env.DATABASE_URL,
		NODE_ENV: process.env.NODE_ENV,
		BETTER_AUTH_SECRET: process.env.BETTER_AUTH_SECRET,
		REQUIRE_TWO_FACTOR: process.env.REQUIRE_TWO_FACTOR,
		GOOGLE_CLIENT_ID: process.env.GOOGLE_CLIENT_ID,
		GOOGLE_CLIENT_SECRET: process.env.GOOGLE_CLIENT_SECRET,
		GOOGLE_SHARED_CLIENT_ID: process.env.GOOGLE_SHARED_CLIENT_ID,
		GOOGLE_SHARED_CLIENT_SECRET: process.env.GOOGLE_SHARED_CLIENT_SECRET,
		APPLE_CLIENT_ID: process.env.APPLE_CLIENT_ID,
		APPLE_CLIENT_SECRET: process.env.APPLE_CLIENT_SECRET,
		AWS_REGION: process.env.AWS_REGION,
		EMAIL_FROM: process.env.EMAIL_FROM,
		STRIPE_SECRET_KEY: process.env.STRIPE_SECRET_KEY,
		STRIPE_WEBHOOK_SIGNING_SECRET: process.env.STRIPE_WEBHOOK_SIGNING_SECRET,
		TURNSTILE_SECRET_KEY: process.env.TURNSTILE_SECRET_KEY,
		AI_MODEL: process.env.AI_MODEL,
		AI_MODEL_FALLBACK: process.env.AI_MODEL_FALLBACK,
		ANTHROPIC_API_KEY: process.env.ANTHROPIC_API_KEY,
		OPENAI_API_KEY: process.env.OPENAI_API_KEY,
		VERCEL_ENV: process.env.VERCEL_ENV,
		DEPLOY_ENV: process.env.DEPLOY_ENV,
		NEXT_PUBLIC_APP_URL: process.env.NEXT_PUBLIC_APP_URL,
		NEXT_PUBLIC_APPLE_ENABLED: process.env.NEXT_PUBLIC_APPLE_ENABLED,
		NEXT_PUBLIC_SIGNUP_ENABLED: process.env.NEXT_PUBLIC_SIGNUP_ENABLED,
		NEXT_PUBLIC_AI_FEATURES_ENABLED: process.env.NEXT_PUBLIC_AI_FEATURES_ENABLED,
		NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY: process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY,
		NEXT_PUBLIC_STRIPE_PRICE_ID: process.env.NEXT_PUBLIC_STRIPE_PRICE_ID,
		NEXT_PUBLIC_TURNSTILE_SITE_KEY: process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY,
	},
	skipValidation: !!process.env.SKIP_ENV_VALIDATION,
	emptyStringAsUndefined: true,
});
