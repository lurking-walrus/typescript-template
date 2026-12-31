import { existsSync, readFileSync } from "node:fs";
import { basename } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import { FontPreload } from "@/components/font-preload";

const preload = vi.hoisted(() => vi.fn());
vi.mock("react-dom", () => ({ preload }));

describe("font preloads", () => {
	it("are files the theme draws with", () => {
		// The faces come from the package's Tailwind entry, which globals.css imports.
		const dist = "node_modules/@kornorg/design-system/dist";
		expect(readFileSync(`${dist}/tailwind.css`, "utf8")).toContain('@import "./fonts.css"');
		const css = readFileSync(`${dist}/fonts.css`, "utf8");

		FontPreload();

		expect(preload).toHaveBeenCalledTimes(3);
		for (const [url] of preload.mock.calls) {
			const file = fileURLToPath(url);
			expect(existsSync(file), file).toBe(true);
			expect(css).toContain(`fonts/${basename(file)}`);
		}
	});
});
