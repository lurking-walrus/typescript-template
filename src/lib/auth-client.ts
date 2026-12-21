"use client";

import { inferAdditionalFields, twoFactorClient } from "better-auth/client/plugins";
import { createAuthClient } from "better-auth/react";
import type { auth } from "@/lib/auth";

export const authClient = createAuthClient({
	plugins: [
		inferAdditionalFields<typeof auth>(),
		// No `onTwoFactorRedirect`: the sign-in form reads `twoFactorRedirect` off the
		// result itself, so the `next` it carries survives the extra step (ADR-0030).
		twoFactorClient(),
	],
});

export const { signIn, signUp, signOut, useSession } = authClient;
