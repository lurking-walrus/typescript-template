import { createMailer, type MailerOptions, type SendEmailInput } from "@kornorg/email";
import { env } from "@/env";
import { APP_TITLE } from "@/lib/app-identity";

/**
 * This app's mailer (`@kornorg/email`, SES). In development without `EMAIL_FROM` it prints
 * the message, links included, to the server console. A production server without
 * `EMAIL_FROM` and `AWS_REGION` refuses to start (src/instrumentation.ts).
 */
export function makeMailer(overrides: Partial<MailerOptions> = {}) {
	return createMailer({
		from: env.EMAIL_FROM,
		ses: { region: env.AWS_REGION },
		brand: { name: APP_TITLE, footer: APP_TITLE },
		...overrides,
	});
}

export const mailer = makeMailer();

/** For callers that only care whether it failed. */
export async function sendEmail(input: SendEmailInput): Promise<void> {
	await mailer.sendEmail(input);
}
