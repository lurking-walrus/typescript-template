import { createAuth } from "@kornorg/auth";
import { authOptions } from "@/lib/auth-options";

/**
 * The better-auth server, built by `@kornorg/auth` (ADR-0036): email and password with the
 * password policy, closed sign-up and invitations, two-factor, database rate limits and
 * account deletion. Change what this app passes in src/lib/auth-options.ts.
 */
export const auth = createAuth(authOptions());

export type Session = typeof auth.$Infer.Session;
