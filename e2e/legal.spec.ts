import { expect, test } from "@playwright/test";

// The template's own rules on top of the shared legal styles (src/app/globals.css).
test("legal pages space list items and show what the pointer is on", async ({ page }) => {
	await page.goto("/privacy");

	const second = page.locator("article ul > li + li").first();
	await expect(second).toHaveCSS("margin-top", "4px");

	for (const link of [
		page.locator("article p a").first(),
		page.getByRole("link", { name: "← Back home" }),
	]) {
		const color = () => link.evaluate((el) => getComputedStyle(el).color);
		await page.mouse.move(0, 0);
		const resting = await color();
		await link.hover();
		expect(await color()).not.toBe(resting);
		await expect(link).toHaveCSS("text-decoration-line", "underline");
	}

	const back = await page.getByRole("link", { name: "← Back home" }).boundingBox();
	const column = await page.locator("article").boundingBox();
	expect(back?.width).toBe(column?.width);
});
