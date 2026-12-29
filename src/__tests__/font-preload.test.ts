import { existsSync, readFileSync } from "node:fs";
import { basename } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import { FontPreload } from "@/components/font-preload";

const preload = vi.hoisted(() => vi.fn());
vi.mock("react-dom", () => ({ preload }));

describe("font preloads", () => {
	it("are files the theme draws with", () => {
		const layout = readFileSync("src/app/layout.tsx", "utf8");
		const theme = layout.match(/@kornorg\/design-system\/themes\/[\w-]+\.css/)?.[0] ?? "";
		const css = readFileSync(`node_modules/${theme.replace("/themes/", "/dist/themes/")}`, "utf8");

		FontPreload();

		expect(preload).toHaveBeenCalledTimes(3);
		for (const [url] of preload.mock.calls) {
			const file = fileURLToPath(url);
			expect(existsSync(file), file).toBe(true);
			expect(css).toContain(`fonts/${basename(file)}`);
		}
	});
});
