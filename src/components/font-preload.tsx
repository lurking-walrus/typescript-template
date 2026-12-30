"use client";

import { preload } from "react-dom";

// The files the theme draws the first screen with. The same assets its
// @font-face rules point at, so nothing is downloaded twice.
const FONTS = [
	new URL(
		"../../node_modules/@kornorg/design-system/dist/themes/fonts/Geist-Regular.woff2",
		import.meta.url,
	),
	new URL(
		"../../node_modules/@kornorg/design-system/dist/themes/fonts/Geist-Medium.woff2",
		import.meta.url,
	),
	new URL(
		"../../node_modules/@kornorg/design-system/dist/themes/fonts/Geist-SemiBold.woff2",
		import.meta.url,
	),
];

export function FontPreload() {
	for (const font of FONTS) {
		preload(String(font), { as: "font", type: "font/woff2", crossOrigin: "anonymous" });
	}
	return null;
}
