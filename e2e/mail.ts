/** Where e2e/mail-sink.mts listens, and reading what the app sent through it. */
export const mailPort = Number(process.env.E2E_MAIL_PORT ?? 3025);
export const mailUrl = `http://127.0.0.1:${mailPort}`;

/** The plain-text bodies of the messages sent to `to`, oldest first. */
export async function mailTo(to: string): Promise<string[]> {
	const response = await fetch(`${mailUrl}/messages?to=${encodeURIComponent(to)}`);
	return (await response.json()) as string[];
}
