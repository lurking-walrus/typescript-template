#!/usr/bin/env node
/**
 * After a deploy (.github/workflows/deploy.yml): does the sign-in page show "Continue with
 * Google" exactly when the deploy had a Google client?
 *
 *     GOOGLE_OWN=true|false node scripts/check-google-sign-in.mts <url>
 */

import { pathToFileURL } from "node:url";
import { setTimeout as sleep } from "node:timers/promises";

/** The problems found, one sentence each. None means the page and the credentials agree. */
export async function checkGoogleSignIn(
	url: string,
	expected: boolean,
	request: typeof fetch = fetch,
): Promise<string[]> {
	const problems: string[] = [];
	const res = await request(`${url}/sign-in`, { signal: AbortSignal.timeout(30_000) });
	if (!res.ok) return [`${url}/sign-in answered ${res.status}.`];
	const shown = (await res.text()).includes("Continue with Google");
	if (shown !== expected) {
		problems.push(
			expected
				? "The deploy had a Google client, but the sign-in page has no Google button."
				: "The sign-in page shows the Google button, but the deploy had no Google client.",
		);
	}
	return problems;
}

async function main(): Promise<void> {
	const url = process.argv[2];
	if (!url) throw new Error("No deployed url, so Google sign-in cannot be checked.");
	const expected = process.env.GOOGLE_OWN === "true";
	let problems: string[] = [];
	for (let attempt = 1; attempt <= 6; attempt++) {
		try {
			problems = await checkGoogleSignIn(url, expected);
		} catch (error) {
			problems = [`The check could not run: ${(error as Error).message}`];
		}
		if (problems.length === 0) {
			console.log(`Google sign-in is ${expected ? "on" : "off"}, as set.`);
			return;
		}
		if (attempt < 6) await sleep(20_000);
	}
	for (const problem of problems) console.error(`::error title=Google sign-in check::${problem}`);
	process.exitCode = 1;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) await main();
