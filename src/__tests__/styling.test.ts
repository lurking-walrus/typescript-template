import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { THEME_INIT_SCRIPT } from "@kornorg/design-system/theme-script";
import { NextRequest } from "next/server";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import RootLayout from "@/app/layout";
import proxy from "@/proxy";

// The layout's footer reads env.ts; nothing here needs a real value.
vi.hoisted(() => {
	process.env.SKIP_ENV_VALIDATION = "1";
});

vi.mock("next/server", async (original) => ({
	...(await original<typeof import("next/server")>()),
	connection: async () => {},
}));

/** One Tailwind build, from the design system's entry (ADR-0020). */
describe("globals.css", () => {
	const css = readFileSync("src/app/globals.css", "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
	const imports = [...css.matchAll(/@import\s+"([^"]+)"/g)].map((m) => m[1]);

	it("imports Tailwind once, then the package's entry and one variables-only theme", () => {
		expect(imports).toHaveLength(3);
		expect(imports.slice(0, 2)).toEqual(["tailwindcss", "@kornorg/design-system/tailwind.css"]);
		expect(imports[2]).toMatch(/^@kornorg\/design-system\/themes\/[a-z-]+\.vars\.css$/);
	});

	it("keeps no copy of what the entry provides", () => {
		expect(css).not.toMatch(/@theme|@custom-variant|@source|tw-animate-css/);
	});

	it("is the only place the theme comes from", () => {
		const layout = readFileSync("src/app/layout.tsx", "utf8");
		expect(layout).not.toMatch(/@kornorg\/design-system\/(styles|themes)/);
	});
});

describe("theme script", () => {
	afterEach(() => vi.unstubAllEnvs());

	it("is the package's own, and the production CSP allows it by hash", async () => {
		const html = renderToStaticMarkup(await RootLayout({ children: null }));
		const served = html.match(/<head>.*?<script[^>]*>(.*?)<\/script>/s)?.[1] ?? "";
		expect(served).toBe(THEME_INIT_SCRIPT);

		vi.stubEnv("NODE_ENV", "production");
		const response = proxy(new NextRequest("http://localhost/"));
		const scriptSrc = response.headers.get("content-security-policy")?.match(/script-src [^;]+/);
		const hash = createHash("sha256").update(served, "utf8").digest("base64");
		expect(scriptSrc?.[0]).toContain(`'sha256-${hash}'`);
		expect(scriptSrc?.[0]).not.toContain("unsafe-inline");
	});
});
