import { needsTwoFactorSetup } from "@kornorg/auth/client";
import { Card } from "@kornorg/design-system";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { CliApprove } from "@/components/cli/cli-approve";
import { FormAlert } from "@/components/form-alert";
import { env } from "@/env";
import { getSession, twoFactorSetupHref } from "@/lib/auth/session";
import { CLI_NAME } from "@/lib/cli/identity";
import { parseCliAuthRequest } from "@/lib/cli/oauth";

export const metadata: Metadata = { title: "Approve the command-line tool" };

type Search = Promise<Record<string, string | string[] | undefined>>;

/**
 * `<cli> login` opens this page. A signed-out visitor signs in (or signs up)
 * first and comes straight back; the signed-in user then approves the device.
 * The code goes only to a loopback address on the person's own machine, or is
 * shown here to type into a terminal that has no browser.
 */
export default async function CliAuthPage({ searchParams }: { searchParams: Search }) {
	const q = await searchParams;
	const query = Object.fromEntries(
		Object.entries(q).filter((e): e is [string, string] => typeof e[1] === "string"),
	);
	const session = await getSession();
	const back = `/cli-auth?${new URLSearchParams(query)}`;
	if (!session?.user) redirect(`/sign-in?next=${encodeURIComponent(back)}`);
	// No CLI token for an account that still has to add an authenticator (ADR-0030).
	if (needsTwoFactorSetup(session.user, env.REQUIRE_TWO_FACTOR)) redirect(twoFactorSetupHref(back));
	const parsed = parseCliAuthRequest(q);

	return (
		<div className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center gap-4 px-6 py-16">
			<Card className="flex flex-col gap-4 p-6">
				{parsed.ok ? (
					<>
						<h1 className="text-xl font-semibold tracking-tight">Sign in the {CLI_NAME} CLI?</h1>
						<p className="text-sm">
							<strong>{parsed.request.deviceName}</strong> wants to use your account as{" "}
							<strong>{session.user.email}</strong>. It can do anything you can do in the app,
							including through an AI agent you connect to it.
						</p>
						<p className="text-xs text-muted-foreground">
							Only approve if you just ran <code>{CLI_NAME} login</code> yourself. You can sign this
							device out at any time in Settings → Command line.
						</p>
						<CliApprove
							query={query}
							deviceName={parsed.request.deviceName}
							manual={parsed.request.manual}
						/>
					</>
				) : (
					<>
						<h1 className="text-xl font-semibold tracking-tight">Can't sign in the CLI</h1>
						<FormAlert>{parsed.error}</FormAlert>
					</>
				)}
			</Card>
		</div>
	);
}
