import { expect, test } from "@playwright/test";

// Written in two pieces: Tailwind scans this file too, and would generate the whole
// name itself. Only the package's Switch uses it, so it proves the package is scanned.
const PACKAGE_ONLY_CLASS = ["data-[state=checked]", "translate-x-4"].join(":");

test("one Tailwind build holds the app's and the design system's styles", async ({ page }) => {
	await page.goto("/");
	const found = await page.evaluate((className) => {
		const selectors: string[] = [];
		const walk = (rules: CSSRuleList) => {
			for (const rule of rules) {
				if (rule instanceof CSSStyleRule) selectors.push(rule.selectorText);
				if ("cssRules" in rule) walk(rule.cssRules as CSSRuleList);
			}
		};
		for (const sheet of document.styleSheets) walk(sheet.cssRules);
		return {
			// A selector only Tailwind's preflight has: one per Tailwind build loaded.
			preflight: selectors.filter((s) => s.includes("::-webkit-search-decoration")).length,
			component: selectors.some((s) => s.startsWith(`.${CSS.escape(className)}`)),
		};
	}, PACKAGE_ONLY_CLASS);
	expect(found).toEqual({ preflight: 1, component: true });
});

test("dark mode keeps following the OS while the page is open", async ({ page }) => {
	await page.emulateMedia({ colorScheme: "light" });
	await page.goto("/", { waitUntil: "networkidle" });
	const html = page.locator("html");
	await expect(html).not.toHaveClass(/\bdark\b/);
	await page.emulateMedia({ colorScheme: "dark" });
	await expect(html).toHaveClass(/\bdark\b/);
});
