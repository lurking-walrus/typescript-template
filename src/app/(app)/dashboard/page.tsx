import { Card } from "@kornorg/design-system";
import type { Metadata } from "next";
import Link from "next/link";
import { BillingButton } from "@/components/billing-button";
import { FormAlert } from "@/components/form-alert";
import { ResendVerificationButton } from "@/components/resend-verification-button";
import { SignOutButton } from "@/components/sign-out-button";
import { requireUser } from "@/lib/auth/session";
import { billing } from "@/lib/billing";

export const metadata: Metadata = { title: "Dashboard" };

export default async function DashboardPage() {
	const user = await requireUser({ next: "/dashboard" });

	const plan = billing.enabled ? await billing.getEntitlement(user.id) : null;

	return (
		<div className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-6 px-6 py-16">
			<div className="flex items-center justify-between">
				<h1 className="text-2xl font-semibold tracking-tight">Dashboard</h1>
				<SignOutButton />
			</div>

			<Card className="p-6">
				<div className="flex items-center justify-between">
					<p className="text-sm text-muted-foreground">Signed in as</p>
					<Link href="/settings/profile" className="text-sm font-medium hover:underline">
						Edit →
					</Link>
				</div>
				<p className="text-lg font-medium">{user.name}</p>
				<p className="text-sm text-muted-foreground">{user.email}</p>
				{!user.emailVerified && (
					<div className="mt-3">
						<FormAlert kind="warning">
							Your email isn't verified yet — check your inbox (or the dev server console).
						</FormAlert>
						<ResendVerificationButton email={user.email} />
					</div>
				)}
			</Card>

			{plan && (
				<Card className="flex items-center justify-between p-6">
					<div>
						<p className="text-sm font-medium">Billing</p>
						<p className="text-sm text-muted-foreground">
							{plan.active ? `Plan active (${plan.status})` : "No active subscription"}
						</p>
					</div>
					<BillingButton hasSubscription={plan.active} />
				</Card>
			)}

			<Card className="flex items-center justify-between p-6">
				<div>
					<p className="text-sm font-medium">Security</p>
					<p className="text-sm text-muted-foreground">Two-factor sign-in and backup codes.</p>
				</div>
				<Link href="/settings/security" className="text-sm font-medium hover:underline">
					Manage →
				</Link>
			</Card>

			{/* cli:begin */}
			<Card className="flex items-center justify-between p-6">
				<div>
					<p className="text-sm font-medium">Command line</p>
					<p className="text-sm text-muted-foreground">
						Use your account from a terminal or an AI agent.
					</p>
				</div>
				<Link href="/settings/cli" className="text-sm font-medium hover:underline">
					Set up →
				</Link>
			</Card>
			{/* cli:end */}

			<p className="text-sm text-muted-foreground">
				This page is protected by <code className="font-mono">requireUser()</code>. Replace it with
				your app.
			</p>
		</div>
	);
}
