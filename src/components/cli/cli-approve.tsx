"use client";

import { Button } from "@kornorg/design-system";
import { useAction } from "next-safe-action/hooks";
import { useState } from "react";
import { decideCliAuth } from "@/lib/cli/actions";

type Outcome =
	| { kind: "code"; code: string }
	| { kind: "denied" }
	| { kind: "sent" }
	| { kind: "error"; message: string };

/** Approve / Cancel for a `<cli> login` request. */
export function CliApprove({
	query,
	deviceName,
	manual,
}: {
	query: Record<string, string>;
	deviceName: string;
	manual: boolean;
}) {
	const [outcome, setOutcome] = useState<Outcome | null>(null);
	const [copied, setCopied] = useState(false);

	const decide = useAction(decideCliAuth, {
		onSuccess: ({ data }) => {
			if (!data) return;
			if (!data.ok) return setOutcome({ kind: "error", message: data.error });
			if ("redirectTo" in data && data.redirectTo) {
				setOutcome({ kind: "sent" });
				window.location.assign(data.redirectTo);
			} else if ("code" in data && data.code) {
				setOutcome({ kind: "code", code: data.code });
			} else {
				setOutcome({ kind: "denied" });
			}
		},
		onError: () =>
			setOutcome({ kind: "error", message: "Something went wrong. Run the login command again." }),
	});

	if (outcome?.kind === "code") {
		return (
			<div className="flex flex-col gap-3" data-testid="cli-code">
				<p className="text-sm">
					Type this code into your terminal. It works once, within 5 minutes.
				</p>
				<code className="rounded bg-muted p-3 text-center font-mono text-2xl tracking-widest">
					{outcome.code}
				</code>
				<Button
					type="button"
					variant="outline"
					className="w-fit"
					onClick={async () => {
						await navigator.clipboard.writeText(outcome.code);
						setCopied(true);
					}}
				>
					{copied ? "Copied" : "Copy code"}
				</Button>
			</div>
		);
	}
	if (outcome?.kind === "sent") {
		return <p className="text-sm">Approved. You can close this tab and return to your terminal.</p>;
	}
	if (outcome?.kind === "denied") {
		return <p className="text-sm">Cancelled. Nothing was signed in.</p>;
	}

	return (
		<div className="flex flex-col gap-3">
			<div className="flex gap-2">
				<Button
					type="button"
					disabled={decide.isPending}
					onClick={() => decide.execute({ query, approve: true })}
				>
					Approve
				</Button>
				<Button
					type="button"
					variant="outline"
					disabled={decide.isPending}
					onClick={() => decide.execute({ query, approve: false })}
				>
					Cancel
				</Button>
			</div>
			{manual && (
				<p className="text-xs text-muted-foreground">
					After you approve, this page shows a short code to type into {deviceName}.
				</p>
			)}
			{outcome?.kind === "error" && (
				<p role="alert" className="text-sm text-destructive">
					{outcome.message}
				</p>
			)}
		</div>
	);
}
