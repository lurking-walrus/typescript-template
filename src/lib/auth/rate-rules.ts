/**
 * Per-path limits on better-auth's limiter, per client IP (typescript-template#161, from
 * career-manager's auth-rate-limit.ts). Stricter than the built-ins where a guess is
 * possible: the built-in sign-in rule (3 per 10 s) still allows about 1,000 tries an hour.
 * A person mistyping a password never meets these; a script feels them at once.
 */
export const AUTH_RATE_RULES: Record<string, { window: number; max: number }> = {
	// Password guessing.
	"/sign-in/email": { window: 60, max: 5 },
	// Starts a redirect; cheap, still bounded.
	"/sign-in/social": { window: 60, max: 10 },
	"/sign-up/email": { window: 3600, max: 10 },
	// A 6-digit code is a million guesses; this budget is what makes it a factor.
	"/two-factor/*": { window: 60, max: 5 },
	// Each of these lands in someone's inbox.
	"/request-password-reset": { window: 3600, max: 5 },
	"/forget-password": { window: 3600, max: 5 },
	"/send-verification-email": { window: 3600, max: 5 },
	"/reset-password": { window: 3600, max: 10 },
	"/reset-password/*": { window: 3600, max: 20 },
};
