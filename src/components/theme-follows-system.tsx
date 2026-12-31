"use client";

import { useTheme } from "@kornorg/design-system";

/**
 * <ThemeScript /> applies the theme once, before paint. `useTheme()` is what keeps
 * following the OS afterwards, so an app with no <ThemeToggle /> still mounts it.
 */
export function ThemeFollowsSystem() {
	useTheme();
	return null;
}
