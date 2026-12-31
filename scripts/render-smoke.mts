#!/usr/bin/env node
/**
 * Production-render smoke test (ADR-0021): the routes this app must server-render under the
 * strict production Content-Security-Policy. The runner is `@kornorg/app-tools/smoke`.
 *
 * Usage, after `next build`:
 *   node scripts/render-smoke.mts                 # spawns `next start` on PORT (default 3000)
 *   SMOKE_BASE_URL=https://preview… node scripts/render-smoke.mts   # test a running server
 */

import { runSmoke, type SmokeCheck } from "@kornorg/app-tools/smoke";

// Functional/heading markers, chosen to survive restyles and app renames where
// possible. The auth routes are the high-risk ones (client components + forms +
// URL params); the reset-password checks are the specific regression guard.
const CHECKS: SmokeCheck[] = [
	{ path: "/", desc: "home", contains: ["Get started"] },
	{ path: "/sign-in", desc: "sign-in form", contains: ['type="email"', 'type="password"'] },
	{
		path: "/sign-up",
		desc: "sign-up form",
		contains: ['type="email"', 'type="password"', "Create account"],
	},
	{
		path: "/forgot-password",
		desc: "forgot-password form",
		contains: ['type="email"', "Reset your password"],
	},
	{
		path: "/verify-email",
		desc: "resend-verification form",
		contains: ['type="email"', "Resend verification email", "Send verification link"],
	},
	{
		path: "/reset-password?token=smoke-test-token",
		desc: "reset-password with token (regression guard: must NOT be a blank shell)",
		contains: ["New password", "Confirm new password", "Reset password"],
		atLeast: { needle: 'type="password"', count: 2 },
	},
	{
		path: "/reset-password",
		desc: "reset-password without token",
		contains: ["This reset link is invalid or has expired.", "Request a new link"],
	},
	{
		path: "/support",
		desc: "support form",
		contains: ['type="email"', "Contact support", "Send message"],
	},
	{ path: "/terms", desc: "terms", contains: ["Terms of Service"] },
	{ path: "/privacy", desc: "privacy", contains: ["Privacy Policy"] },
	{ path: "/acceptable-use", desc: "acceptable-use", contains: ["Acceptable Use Policy"] },
	{ path: "/ai-disclosure", desc: "ai-disclosure", contains: ["AI Disclosure"] },
	{ path: "/cookies", desc: "cookies", contains: ["Cookie Policy"] },
	{
		path: "/smoke-no-such-page",
		desc: "not-found page",
		status: 404,
		contains: ["could not be found"],
	},
];

await runSmoke({
	checks: CHECKS,
	// A production server won't start without a sender. Nothing here sends mail.
	env: { EMAIL_FROM: "noreply@render-smoke.app", AWS_REGION: "us-east-1" },
});
