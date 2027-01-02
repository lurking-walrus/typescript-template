import { expect, test } from "@playwright/test";
import { signUp } from "./helpers";

/**
 * Email/password happy path: sign up → land on the protected dashboard →
 * sign out → confirm the dashboard now redirects to sign-in.
 *
 * Requires a database (the server connects to DATABASE_URL). Run with `pnpm e2e`
 * after `pnpm bootstrap`; the nightly runs it too (ADR-0040).
 */
test("sign up, reach dashboard, sign out, get redirected", async ({ page }) => {
	const { email } = await signUp(page);

	await expect(page.getByText(email)).toBeVisible();

	await page.getByRole("button", { name: "Sign out" }).click();
	await expect(page).toHaveURL(/\/sign-in/);

	// Protected route now bounces to sign-in (via middleware cookie check or the
	// server-side requireUser guard — either way, no access).
	await page.goto("/dashboard");
	await expect(page).toHaveURL(/\/sign-in/);
});

test("middleware redirects a cold request to a protected route", async ({ browser }) => {
	// Fresh context = no cookies at all, so the optimistic middleware check fires
	// and preserves the intended destination in `next`.
	const context = await browser.newContext();
	const page = await context.newPage();
	await page.goto("/dashboard");
	await expect(page).toHaveURL(/\/sign-in\?next=%2Fdashboard/);
	await context.close();
});
