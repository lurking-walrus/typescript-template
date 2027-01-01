import { Card } from "@kornorg/design-system";
import type { Metadata } from "next";
import Link from "next/link";
import { DisplayNameForm } from "@/components/account/display-name-form";
import { SignInSettings } from "@/components/account/sign-in-settings";
import { requireUser } from "@/lib/auth/session";
import { getMe } from "@/lib/profile/operations";
import { webContext } from "@/operations/web";

export const metadata: Metadata = { title: "Profile" };

type Search = Promise<Record<string, string | string[] | undefined>>;

/** Settings → Profile: a page that reads through an operation, like the API does (ADR-0033). */
export default async function ProfileSettingsPage({ searchParams }: { searchParams: Search }) {
	await requireUser({ next: "/settings/profile" });
	const { user } = await getMe.run(await webContext(), {});
	// A refused Google connection comes back here with `?error=`.
	const { error } = await searchParams;

	return (
		<div className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-8 px-6 py-16">
			<header className="flex flex-col gap-2">
				<Link href="/dashboard" className="text-sm text-muted-foreground hover:underline">
					← Dashboard
				</Link>
				<h1 className="text-2xl font-semibold tracking-tight">Profile</h1>
				<p className="text-sm text-muted-foreground">{user.email}</p>
			</header>
			<Card className="p-6">
				<DisplayNameForm initialName={user.name} />
			</Card>
			<section className="flex flex-col gap-3">
				<h2 className="text-lg font-semibold">Sign-in methods</h2>
				<Card className="p-6">
					<SignInSettings errorCode={typeof error === "string" ? error : null} />
				</Card>
			</section>
		</div>
	);
}
