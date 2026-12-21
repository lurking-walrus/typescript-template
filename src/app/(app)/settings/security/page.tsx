import { Card } from "@kornorg/design-system";
import type { Metadata } from "next";
import Link from "next/link";
import { DeleteAccount } from "@/components/account/delete-account";
import { TwoFactorManager } from "@/components/two-factor/two-factor-manager";
import { env } from "@/env";
import { sessionIsFresh } from "@/lib/auth/account-deletion-rules";
import { getSession, requireUser } from "@/lib/auth/session";
import { hasPasswordLogin } from "@/lib/auth/two-factor-account";
import { twoFactorIsOn } from "@/lib/auth/two-factor-policy";

export const metadata: Metadata = { title: "Security" };

/** Settings → Security: two-factor sign-in (ADR-0030) and account deletion (ADR-0031). */
export default async function SecuritySettingsPage() {
	const user = await requireUser({ next: "/settings/security" });
	const hasPassword = await hasPasswordLogin(user.id);
	const session = await getSession();
	const sessionCreatedAt = session ? new Date(session.session.createdAt).getTime() : 0;

	return (
		<div className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-8 px-6 py-16">
			<header className="flex flex-col gap-2">
				<Link href="/dashboard" className="text-sm text-muted-foreground hover:underline">
					← Dashboard
				</Link>
				<h1 className="text-2xl font-semibold tracking-tight">Security</h1>
			</header>
			<section className="flex flex-col gap-3">
				<h2 className="text-lg font-semibold">Two-factor sign-in</h2>
				<Card className="p-6">
					<TwoFactorManager
						enabled={twoFactorIsOn(user)}
						hasPassword={hasPassword}
						required={env.REQUIRE_TWO_FACTOR}
					/>
				</Card>
			</section>
			<section className="flex flex-col gap-3">
				<h2 className="text-lg font-semibold">Delete account</h2>
				<Card className="p-6">
					<DeleteAccount
						hasPassword={hasPassword}
						twoFactorEnabled={twoFactorIsOn(user)}
						sessionFresh={sessionIsFresh(Date.now() - sessionCreatedAt)}
					/>
				</Card>
			</section>
		</div>
	);
}
