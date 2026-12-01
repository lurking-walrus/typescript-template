"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod/v4";
import { authActionClient } from "@/lib/safe-action";
import { CLI_SETTINGS_PATH } from "./identity";
import { loopbackRedirect, parseCliAuthRequest } from "./oauth";
import { createAuthCode, signOutCliSession } from "./sessions";

/** The approval page posts its original query back, and it is validated again here. */
const decisionSchema = z.object({
	query: z.record(z.string(), z.string()),
	approve: z.boolean(),
});

export const decideCliAuth = authActionClient
	.schema(decisionSchema)
	.action(async ({ parsedInput, ctx }) => {
		const parsed = parseCliAuthRequest(parsedInput.query);
		if (!parsed.ok) return { ok: false as const, error: parsed.error };
		const r = parsed.request;
		if (!parsedInput.approve) {
			return r.manual
				? { ok: true as const, denied: true as const }
				: {
						ok: true as const,
						redirectTo: loopbackRedirect(r.redirectUri, { error: "access_denied", state: r.state }),
					};
		}
		const code = await createAuthCode(ctx.user.id, {
			codeChallenge: r.codeChallenge,
			redirectUri: r.redirectUri,
			deviceName: r.deviceName,
		});
		revalidatePath(CLI_SETTINGS_PATH);
		// No browser on the CLI's machine: the person types this code there.
		// Loopback: the browser hands the code straight to the waiting CLI.
		return r.manual
			? { ok: true as const, code }
			: {
					ok: true as const,
					redirectTo: loopbackRedirect(r.redirectUri, { code, state: r.state }),
				};
	});

export const signOutDevice = authActionClient
	.schema(z.object({ id: z.string().min(1).max(64) }))
	.action(async ({ parsedInput, ctx }) => {
		const ok = await signOutCliSession(ctx.user.id, parsedInput.id);
		revalidatePath(CLI_SETTINGS_PATH);
		return { ok };
	});
