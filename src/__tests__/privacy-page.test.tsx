import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import PrivacyPage from "@/app/(legal)/privacy/page";

const config = vi.hoisted(() => ({ aiSubprocessors: [] as string[] }));
vi.mock("@/content/legal/config", () => ({ LEGAL_VERSION: "1.0", legalConfig: config }));

/** The text a visitor reads, without the markup. */
const text = () => renderToStaticMarkup(<PrivacyPage />).replace(/<[^>]*>/g, "");

describe("the privacy page's AI providers", () => {
	beforeEach(() => {
		config.aiSubprocessors = [];
	});

	it("leaves the sentence out when no provider is listed", () => {
		expect(text()).not.toContain("AI providers, when you use an AI feature");
	});

	it("names the listed providers", () => {
		config.aiSubprocessors = ["Anthropic", "OpenAI"];
		expect(text()).toContain(
			"AI providers, when you use an AI feature — currently: Anthropic, OpenAI (see AI Disclosure for what",
		);
	});
});
