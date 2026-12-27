import { defineConsent } from "@kornorg/legal";
import type { ConsentBannerText } from "@kornorg/legal/client";
import Link from "next/link";

/**
 * The template sets only strictly necessary cookies, so this is a notice with no categories.
 * Before adding analytics, ads or other tracking, add a category here and load it through
 * `ConsentScript` (see @kornorg/legal), and list its cookies in the Cookie Policy.
 */
export const consentConfig = defineConsent({
	// The copied banner stored its dismissal here, so nobody is told twice.
	legacy: { noticeKeys: ["cookie-notice-dismissed"] },
});

export const bannerText: ConsentBannerText = {
	label: "Cookie notice",
	message: (
		<p>
			We use essential cookies to keep you signed in and to run this site. See our{" "}
			<Link href="/cookies">Cookie Policy</Link>.
		</p>
	),
	acknowledge: "Got it",
};
