import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import PrivacyPage from "@/app/(legal)/privacy/page";

const config = vi.hoisted(() => ({ aiSubprocessors: [] as string[] }));
vi.mock("@/content/legal/config", () => ({ LEGAL_VERSION: "1.0", legalConfig: config }));

const html = () => renderToStaticMarkup(<PrivacyPage />);

describe("the privacy page's AI providers", () => {
	beforeEach(() => {
		config.aiSubprocessors = [];
	});

	it("leaves the sentence out when no provider is listed", () => {
		expect(html()).not.toContain("AI providers, when you use an AI feature");
	});

	it("names the listed providers", () => {
		config.aiSubprocessors = ["Anthropic", "OpenAI"];
		expect(html()).toContain(
			'AI providers, when you use an AI feature — currently: Anthropic, OpenAI (see <a href="/ai-disclosure">',
		);
	});
});
