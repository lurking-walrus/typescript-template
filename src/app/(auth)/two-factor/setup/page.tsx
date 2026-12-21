import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { TwoFactorManager } from "@/components/two-factor/two-factor-manager";
import { env } from "@/env";
import { getSession } from "@/lib/auth/session";
import { hasPasswordLogin } from "@/lib/auth/two-factor-account";
import { safeNextPath, TWO_FACTOR_SETUP_PAGE } from "@/lib/auth/two-factor-page";
import { twoFactorIsOn } from "@/lib/auth/two-factor-policy";

export const metadata: Metadata = { title: "Set up two-factor sign-in" };

type Search = Promise<Record<string, string | string[] | undefined>>;

/**
 * Where `requireUser()` sends an account without an authenticator while REQUIRE_TWO_FACTOR
 * is on (ADR-0030). Uses `getSession()`, not `requireUser()`, which would send it here again.
 */
export default async function TwoFactorSetupPage({ searchParams }: { searchParams: Search }) {
	const raw = (await searchParams).next;
	const next = safeNextPath(typeof raw === "string" ? raw : undefined);
	const session = await getSession();
	if (!session?.user) {
		const back = `${TWO_FACTOR_SETUP_PAGE}?next=${encodeURIComponent(next)}`;
		redirect(`/sign-in?next=${encodeURIComponent(back)}`);
	}
	if (twoFactorIsOn(session.user)) redirect(next);
	const hasPassword = await hasPasswordLogin(session.user.id);
	return (
		<div className="flex flex-col gap-6">
			<div className="flex flex-col gap-1">
				<h1 className="text-xl font-semibold tracking-tight">Set up two-factor sign-in</h1>
				<p className="text-sm text-muted-foreground">
					{env.REQUIRE_TWO_FACTOR
						? "Every account here signs in with a code from an authenticator app as well. Set yours up to continue."
						: "Add a code from an authenticator app to your sign-in."}
				</p>
			</div>
			<TwoFactorManager
				enabled={false}
				hasPassword={hasPassword}
				required={env.REQUIRE_TWO_FACTOR}
				next={next}
			/>
		</div>
	);
}
