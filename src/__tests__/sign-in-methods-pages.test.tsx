import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import ProfileSettingsPage from "@/app/(app)/settings/profile/page";
import { AuthForm } from "@/components/auth-form";
import { APP_TITLE } from "@/lib/app-identity";
import { finishConnecting } from "@/lib/auth/finish-connecting";

const page = vi.hoisted(() => ({
	query: "",
	prompt: vi.fn(),
	section: vi.fn(),
}));
vi.mock("next/navigation", () => ({
	useRouter: () => ({}),
	useSearchParams: () => new URLSearchParams(page.query),
}));
vi.mock("@/lib/auth-client", () => ({ authClient: {}, signIn: {}, signUp: {} }));
// The components are `@kornorg/auth`'s and ask the server from the browser, so what is held
// here is what this app's pages hand them.
vi.mock("@kornorg/auth/sign-in-methods", () => ({
	usePendingSignInMethod: () => null,
	ConnectPrompt: (props: object) => {
		page.prompt(props);
		return null;
	},
	SignInMethods: (props: object) => {
		page.section(props);
		return null;
	},
}));
vi.mock("@/lib/auth/session", () => ({ requireUser: async () => ({}) }));
vi.mock("@/operations/web", () => ({ webContext: async () => ({}) }));
vi.mock("@/lib/profile/operations", () => ({
	getMe: { run: async () => ({ user: { email: "ada@example.com", name: "Ada" } }) },
}));
vi.mock("@/components/account/display-name-form", () => ({ DisplayNameForm: () => null }));

afterEach(() => {
	page.query = "";
	page.prompt.mockClear();
	vi.unstubAllGlobals();
});

const signIn = () => renderToStaticMarkup(<AuthForm mode="sign-in" google />);

describe("the sign-in page's connect prompt", () => {
	it("is given Google's refusal of an existing account", () => {
		page.query = "error=account_not_linked";
		expect(signIn()).not.toContain("text-destructive");
		expect(page.prompt).toHaveBeenCalledWith(
			expect.objectContaining({
				appName: APP_TITLE,
				errorCode: "account_not_linked",
			}),
		);
	});

	it("leaves other errors to the form", () => {
		page.query = "error=email_not_verified";
		expect(signIn()).toContain("text-destructive");
		expect(page.prompt).toHaveBeenCalledWith(expect.objectContaining({ errorCode: null }));
	});
});

describe("after the password", () => {
	const answer = (body: object) => {
		const fetch = vi.fn(async (_url: string, _init?: RequestInit) => Response.json(body));
		vi.stubGlobal("fetch", fetch);
		return fetch;
	};

	it("goes on as usual when nothing is waiting", async () => {
		answer({ provider: null });
		expect(await finishConnecting("/dashboard")).toBe(false);
	});

	it("goes to Google to connect, and back to where the person was going", async () => {
		const assign = vi.fn();
		vi.stubGlobal("window", { location: { assign } });
		const fetch = answer({ provider: "google", url: "https://accounts.google.test/auth" });
		expect(await finishConnecting("/settings/cli")).toBe(true);
		expect(assign).toHaveBeenCalledWith("https://accounts.google.test/auth");
		expect(JSON.parse(fetch.mock.calls[1]?.[1]?.body as string)).toMatchObject({
			callbackURL: "/settings/cli",
			errorCallbackURL: "/settings/profile",
		});
	});
});

describe("the profile page's sign-in methods", () => {
	it("has the section, and passes it a refused connection's error", async () => {
		const html = renderToStaticMarkup(
			await ProfileSettingsPage({
				searchParams: Promise.resolve({ error: "email_does_not_match" }),
			}),
		);
		expect(html).toContain("Sign-in methods");
		expect(page.section).toHaveBeenCalledWith(
			expect.objectContaining({
				callbackURL: "/settings/profile",
				errorCode: "email_does_not_match",
			}),
		);
	});
});
