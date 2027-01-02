import type { Page } from "@playwright/test";
import { expect } from "@playwright/test";
import { mailTo } from "./mail";

/** True when the suite runs against a production build (see playwright.config.ts). */
export const production = process.env.E2E_SERVER === "start";

export const password = "correct horse battery staple";

/** Fill in the sign-up form for a brand-new user and submit it. */
export async function submitSignUp(page: Page): Promise<{ email: string; name: string }> {
	const stamp = `${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
	const email = `e2e-${stamp}@example.com`;
	const name = "E2E User";

	await page.goto("/sign-up");
	await page.getByLabel("Name").fill(name);
	await page.getByLabel("Email").fill(email);
	await page.getByLabel("Password", { exact: true }).fill(password);
	await page.getByLabel("Confirm password").fill(password);
	// Sign-up requires accepting the current ToS/Privacy (enforced server-side); the
	// submit button stays disabled until this is ticked.
	await page.getByRole("checkbox").check();
	await page.getByRole("button", { name: "Create account" }).click();
	return { email, name };
}

/**
 * Sign up a brand-new user through the real UI and land on the dashboard.
 * A production build requires a verified email first, so there the emailed link
 * is followed, which signs the user in. The dev server leaves the account
 * unverified.
 */
export async function signUp(page: Page): Promise<{ email: string; name: string }> {
	const account = await submitSignUp(page);
	if (production) {
		// No session yet: the form asks them to open the link we mailed.
		await expect(page.getByRole("heading", { name: "Check your email" })).toBeVisible();
		await expect.poll(async () => (await mailTo(account.email)).length).toBeGreaterThan(0);
		const [message] = await mailTo(account.email);
		const link = /https?:\/\/\S+verify-email\S+/.exec(message ?? "")?.[0];
		expect(link, "a verification link in the email").toBeDefined();
		await page.goto(link as string);
	}
	await expect(page).toHaveURL(/\/dashboard/);
	return account;
}
