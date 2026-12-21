import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { TwoFactorChallenge } from "@/components/two-factor/two-factor-challenge";
import { getSession } from "@/lib/auth/session";
import { safeNextPath } from "@/lib/auth/two-factor-page";

export const metadata: Metadata = { title: "Two-factor sign-in" };

type Search = Promise<Record<string, string | string[] | undefined>>;

/** The code step of signing in (ADR-0030), after a password, Google or Apple. */
export default async function TwoFactorPage({ searchParams }: { searchParams: Search }) {
	const raw = (await searchParams).next;
	const next = safeNextPath(typeof raw === "string" ? raw : undefined);
	// Already through (a second tab, the back button): nothing left to verify.
	if (await getSession()) redirect(next);
	return (
		<div className="flex flex-col gap-6">
			<div className="flex flex-col gap-1">
				<h1 className="text-xl font-semibold tracking-tight">Two-factor sign-in</h1>
				<p className="text-sm text-muted-foreground">
					Your account asks for a second step when you sign in.
				</p>
			</div>
			<TwoFactorChallenge next={next} />
		</div>
	);
}
