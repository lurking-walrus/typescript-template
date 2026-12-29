import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/** The legal pages use their own face names so a late font can't move their text (#248). */
describe("legal page fonts", () => {
	const css = readFileSync("src/app/globals.css", "utf8");
	const faces = [...css.matchAll(/@font-face\s*\{[^}]*"Geist legal"[^}]*\}/g)].map((m) => m[0]);

	it("never swap in after the text is drawn", () => {
		expect(faces).toHaveLength(3);
		for (const face of faces) expect(face).toContain("font-display: optional");
	});

	it("use the files the theme and the preload use", () => {
		for (const face of faces) {
			const url = face.match(/url\("([^"]+)"\)/)?.[1] ?? "";
			expect(url).toContain("@kornorg/design-system/dist/themes/fonts/");
			expect(existsSync(join("src/app", url)), url).toBe(true);
		}
	});

	it("are what the legal layout draws with", () => {
		expect(readFileSync("src/app/(legal)/layout.tsx", "utf8")).toContain("legal-type");
		expect(css).toMatch(/\.legal-type[^{]*\{\s*font-family:\s*"Geist legal"/);
	});
});
