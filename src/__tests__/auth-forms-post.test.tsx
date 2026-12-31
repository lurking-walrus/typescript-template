import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { AuthForm } from "@/components/auth-form";
import { ResetPasswordForm } from "@/components/reset-password-form";

vi.mock("next/navigation", () => ({
	useRouter: () => ({}),
	useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/lib/auth-client", () => ({ authClient: {}, signIn: {}, signUp: {} }));

const posts = /<form[^>]* method="post"/;

// The server-rendered forms state their method themselves.
describe("auth forms as the server renders them", () => {
	it.each(["sign-in", "sign-up"] as const)("posts the %s form", (mode) => {
		expect(renderToStaticMarkup(<AuthForm mode={mode} google={false} />)).toMatch(posts);
	});

	it("posts the reset-password form", () => {
		expect(renderToStaticMarkup(<ResetPasswordForm token="made-up-token" />)).toMatch(posts);
	});
});
