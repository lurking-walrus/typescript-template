import { describeLegalKit } from "@kornorg/legal/testing";
import { LEGAL_VERSION, legalConfig } from "@/content/legal/config";
import { consentConfig } from "@/content/legal/consent";

describeLegalKit({
	config: legalConfig,
	version: LEGAL_VERSION,
	consent: consentConfig,
	// The template ships placeholder company details. Delete this once
	// src/content/legal/config.ts holds the app's own (docs/legal.md).
	configCheck: {
		allow: [
			"companyName",
			"contactEmail",
			"privacyEmail",
			"supportEmail",
			"effectiveDate",
			"lastUpdated",
		],
	},
	// The privacy page doesn't name every provider yet: a wording change for the owner
	// (https://github.com/lurking-walrus/typescript-template/issues/181). Turn on when it does.
	audit: false,
});
