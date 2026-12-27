import { describeLegalKit } from "@kornorg/legal/testing";
import { LEGAL_VERSION, legalConfig } from "@/content/legal/config";
import { consentConfig } from "@/content/legal/consent";
import packageJson from "../../package.json";

describeLegalKit({
	config: legalConfig,
	version: LEGAL_VERSION,
	consent: consentConfig,
	// The template ships placeholder company details, which are only reported here. An app
	// made from it has another name, so it fails until src/content/legal/config.ts is filled in.
	template: packageJson.name === "typescript-template",
	// The privacy page doesn't name every provider yet: a wording change for the owner
	// (https://github.com/lurking-walrus/typescript-template/issues/181). Turn on when it does.
	audit: false,
});
