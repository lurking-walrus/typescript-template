"use server";

import { createSupportHandler, drizzleSupportStore, supportSchema } from "@kornorg/email/support";
import { headers } from "next/headers";
import { legalConfig } from "@/content/legal/config";
import { db } from "@/db";
import { env } from "@/env";
import { mailer } from "@/lib/email";
import { actionClient } from "@/lib/safe-action";

// Made on first use: a build imports this module without the runtime's secrets.
let handle: ReturnType<typeof createSupportHandler> | undefined;

/**
 * Deliver a support request to `legalConfig.supportEmail`. Public — anyone can reach support.
 * `@kornorg/email` does the honeypot, Turnstile (when configured), the rate limits, the
 * `support_request` row and the email. See docs/security.md.
 */
export const submitSupportRequest = actionClient
	.schema(supportSchema)
	.action(async ({ parsedInput }) => {
		handle ??= createSupportHandler({
			mailer,
			supportEmail: legalConfig.supportEmail,
			store: drizzleSupportStore(db),
			ipSalt: env.BETTER_AUTH_SECRET,
			// Set by the CloudFront function in sst.config.ts, over anything the visitor sent.
			// Behind another host, name the header that host sets.
			clientIp: { header: "x-viewer-ip" },
			turnstileSecret: env.TURNSTILE_SECRET_KEY,
			onError: (stage) => console.error(`[support] ${stage} failed`),
		});
		return handle(parsedInput, { headers: await headers() });
	});
