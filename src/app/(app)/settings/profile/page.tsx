import { Card } from "@kornorg/design-system";
import type { Metadata } from "next";
import Link from "next/link";
import { DisplayNameForm } from "@/components/account/display-name-form";
import { requireUser } from "@/lib/auth/session";
import { getMe } from "@/lib/profile/operations";
import { webContext } from "@/operations/web";

export const metadata: Metadata = { title: "Profile" };

/** Settings → Profile: a page that reads through an operation, like the API does (ADR-0032). */
export default async function ProfileSettingsPage() {
	await requireUser({ next: "/settings/profile" });
	const { user } = await getMe.run(await webContext(), {});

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
		</div>
	);
}
