import type { Metadata } from "next";
import Link from "next/link";
import { CliDevices } from "@/components/cli/cli-devices";
import { env } from "@/env";
import { requireUser } from "@/lib/auth/session";
import { CLI_NAME, CLI_TARGETS, cliBinaryName } from "@/lib/cli/identity";
import { listDevices } from "@/lib/devices/operations";
import { webContext } from "@/operations/web";

export const metadata: Metadata = { title: "Command line" };

const fmt = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric" });

const Code = ({ children }: { children: string }) => (
	<pre className="overflow-x-auto rounded-md bg-muted p-3 text-xs">
		<code>{children}</code>
	</pre>
);

/** Settings → Command line: install steps and the devices signed in with `<cli> login`. */
export default async function CliSettingsPage() {
	await requireUser({ next: "/settings/cli" });
	const { items: devices } = await listDevices.run(await webContext(), { limit: 100 });
	const base = env.NEXT_PUBLIC_APP_URL.replace(/\/$/, "");

	return (
		<div className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-8 px-6 py-16">
			<header className="flex flex-col gap-2">
				<Link href="/dashboard" className="text-sm text-muted-foreground hover:underline">
					← Dashboard
				</Link>
				<h1 className="text-2xl font-semibold tracking-tight">Command line</h1>
				<p className="text-sm text-muted-foreground">
					The <code>{CLI_NAME}</code> command-line tool lets you, or an AI agent working for you,
					use your account from a terminal. You sign it in once in your browser; there's no key to
					copy.
				</p>
			</header>

			<section className="flex flex-col gap-3">
				<h2 className="text-lg font-semibold">Signed-in devices</h2>
				<CliDevices
					devices={devices.map((d) => ({
						id: d.id,
						deviceName: d.name,
						createdLabel: fmt.format(new Date(d.createdAt)),
						lastUsedLabel: d.lastUsedAt ? fmt.format(new Date(d.lastUsedAt)) : "never",
					}))}
				/>
			</section>

			<section className="flex flex-col gap-3">
				<h2 className="text-lg font-semibold">1. Install</h2>
				<p className="text-sm text-muted-foreground">macOS or Linux:</p>
				<Code>{`curl -fsSL ${base}/install.sh | sh`}</Code>
				<p className="text-sm text-muted-foreground">Windows (PowerShell):</p>
				<Code>{`irm ${base}/install.ps1 | iex`}</Code>
				<p className="text-xs text-muted-foreground">
					Or download a build:{" "}
					{CLI_TARGETS.map(({ label, os, arch }, i) => (
						<span key={label}>
							{i > 0 && " · "}
							<a
								className="underline underline-offset-2"
								href={`/downloads/${cliBinaryName(os, arch)}`}
							>
								{label}
							</a>
						</span>
					))}{" "}
					(
					<a className="underline underline-offset-2" href="/downloads/SHA256SUMS.txt">
						checksums
					</a>
					)
				</p>
			</section>

			<section className="flex flex-col gap-3">
				<h2 className="text-lg font-semibold">2. Sign in</h2>
				<p className="text-sm text-muted-foreground">
					Your browser opens; sign in if asked and click <strong>Approve</strong>. On a machine
					without a browser (SSH), it shows a link to open anywhere and asks for a short code.
				</p>
				<Code>{`${CLI_NAME} login`}</Code>
			</section>

			<section className="flex flex-col gap-3">
				<h2 className="text-lg font-semibold">3. Connect an AI agent</h2>
				<p className="text-sm text-muted-foreground">
					Agents get JSON automatically. To give one the tools over MCP, for example Claude Code:
				</p>
				<Code>{`claude mcp add ${CLI_NAME} -- ${CLI_NAME} mcp`}</Code>
			</section>
		</div>
	);
}
