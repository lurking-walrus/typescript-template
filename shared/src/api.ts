import { z } from "zod/v4";

/**
 * HTTP contract between the web backend and the mobile app. The route handler
 * builds responses that satisfy these schemas; the client parses with them.
 */
export const ME_PATH = "/api/me";

/**
 * A session route's 403 body while the account still has to set up two-factor sign-in
 * (REQUIRE_TWO_FACTOR, the web app's ADR-0030). Set up happens in the web app.
 */
export const TWO_FACTOR_REQUIRED_ERROR = "two_factor_required";
export const TWO_FACTOR_SETUP_PATH = "/two-factor/setup";

export const meResponseSchema = z.object({
	user: z.object({
		id: z.string(),
		name: z.string(),
		email: z.string(),
		emailVerified: z.boolean(),
	}),
});

export type MeResponse = z.infer<typeof meResponseSchema>;
