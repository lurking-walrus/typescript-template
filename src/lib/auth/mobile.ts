import { APP_SCHEME } from "@app/shared/app";
import type { MobileOptions } from "@kornorg/auth";

/**
 * The Expo app's part of the auth server (ADR-0026): its deep-link scheme is a trusted origin,
 * and Expo Go (`exp://`, any Expo project on any host) in development only.
 * `scripts/remove-mobile.sh` overwrites this file for web-only projects, so keep the export name.
 */
export function mobileFor(nodeEnv: string): MobileOptions | undefined {
	return { appScheme: APP_SCHEME, development: nodeEnv === "development" };
}
