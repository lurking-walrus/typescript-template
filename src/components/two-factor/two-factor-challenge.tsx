"use client";

import { challengeIsOver, twoFactorErrorMessage } from "@kornorg/auth/client";
import { Button, Input, Label } from "@kornorg/design-system";
import Link from "next/link";
import { useState } from "react";
import { finishConnecting } from "@/lib/auth/finish-connecting";
import { authClient } from "@/lib/auth-client";

/**
 * The second step of signing in (ADR-0030): a six-digit code from the authenticator app,
 * or one of the backup codes. Never offers "trust this device"; the server refuses it.
 */
export function TwoFactorChallenge({ next }: { next: string }) {
	const [useBackup, setUseBackup] = useState(false);
	const [code, setCode] = useState("");
	const [error, setError] = useState<string | null>(null);
	const [over, setOver] = useState(false);
	const [pending, setPending] = useState(false);

	async function onSubmit(e: React.FormEvent) {
		e.preventDefault();
		setError(null);
		const trimmed = useBackup ? code.trim() : code.replace(/\s/g, "");
		if (!trimmed) return;
		setPending(true);
		const result = useBackup
			? await authClient.twoFactor.verifyBackupCode({ code: trimmed })
			: await authClient.twoFactor.verifyTotp({ code: trimmed });
		if (result.error) {
			setPending(false);
			setError(twoFactorErrorMessage(result.error.code, useBackup));
			setOver(challengeIsOver(result.error.code));
			return;
		}
		// Someone who came from Google to a password account: connect it on the way.
		if (await finishConnecting(next)) return;
		// A full navigation, not router.push: the session cookie was just set and every
		// server component needs to read it fresh.
		window.location.assign(next);
	}

	if (over) {
		return (
			<div className="flex flex-col gap-3">
				<p className="text-sm text-destructive" role="alert">
					{error}
				</p>
				<Button asChild>
					<Link href={`/sign-in?next=${encodeURIComponent(next)}`}>Sign in again</Link>
				</Button>
			</div>
		);
	}

	return (
		<form onSubmit={onSubmit} method="post" className="flex flex-col gap-4">
			<div className="flex flex-col gap-1.5">
				<Label htmlFor="two-factor-code">{useBackup ? "Backup code" : "Authentication code"}</Label>
				<Input
					id="two-factor-code"
					name="code"
					className="font-mono tracking-widest"
					value={code}
					onChange={(e) => setCode(e.target.value)}
					autoComplete="one-time-code"
					inputMode={useBackup ? "text" : "numeric"}
					placeholder={useBackup ? "xxxxx-xxxxx" : "123456"}
					autoFocus
					required
				/>
				<span className="text-xs text-muted-foreground">
					{useBackup
						? "Each backup code works once. You saved them when you set up two-factor sign-in."
						: "Open your authenticator app and enter the 6-digit code it shows for this site."}
				</span>
			</div>
			{error && (
				<p className="text-sm text-destructive" role="alert">
					{error}
				</p>
			)}
			<Button type="submit" disabled={pending}>
				{pending ? "Checking…" : "Verify"}
			</Button>
			<Button
				type="button"
				variant="ghost"
				onClick={() => {
					setUseBackup((v) => !v);
					setCode("");
					setError(null);
				}}
			>
				{useBackup ? "Use your authenticator app instead" : "Use a backup code"}
			</Button>
		</form>
	);
}
