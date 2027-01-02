import { expect, test } from "@playwright/test";
import { password, production, signUp, submitSignUp } from "./helpers";
import { mailTo } from "./mail";

/**
 * Email-verification resend flows: the standalone /verify-email page (for anyone,
 * signed in or not) and the one-click resend on the dashboard's unverified
 * notice (for a signed-in but unverified user). A production build lets no
 * unverified account sign in, so there the refusal at sign-in is tested instead.
 */

test("/verify-email confirms after requesting a new link", async ({ page }) => {
	await page.goto("/verify-email");
	await page.getByLabel("Email").fill("someone@example.com");
	await page.getByRole("button", { name: "Send verification link" }).click();
	await expect(page.getByRole("heading", { name: "Check your email" })).toBeVisible();
});

test("dashboard lets an unverified user resend the verification email", async ({ page }) => {
	test.skip(production, "a production build signs no unverified user in");
	await signUp(page);

	// A freshly signed-up user is unverified, so the notice + resend button show.
	await expect(page.getByText("Your email isn't verified yet")).toBeVisible();
	const resend = page.getByRole("button", { name: "Resend verification email" });
	await expect(resend).toBeVisible();

	await resend.click();
	await expect(page.getByText(/Sent — check your inbox/)).toBeVisible();
});

test("sign-in refuses an unverified user and emails a fresh link", async ({ page }) => {
	test.skip(!production, "the dev server does not require a verified email");
	const { email } = await submitSignUp(page);
	await expect.poll(async () => (await mailTo(email)).length).toBe(1);

	await page.goto("/sign-in");
	await page.getByLabel("Email").fill(email);
	await page.getByLabel("Password", { exact: true }).fill(password);
	await page.getByRole("button", { name: "Sign in" }).click();

	await expect(page.getByText("Your email isn't verified yet.")).toBeVisible();
	await expect.poll(async () => (await mailTo(email)).length).toBe(2);
});
