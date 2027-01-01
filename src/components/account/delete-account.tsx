"use client";

import {
	ACCOUNT_DELETION_PATH,
	DELETE_CONFIRMATION_WORD,
	deletionRequestRefusal,
} from "@kornorg/auth/client";
import { Button, Field, Input } from "@kornorg/design-system";
import { useState } from "react";
import { FormAlert } from "@/components/form-alert";
import { authClient, signOut } from "@/lib/auth-client";

/**
 * Settings → Security → Delete account (ADR-0031). Asks for exactly what the server asks for:
 * the word DELETE, the password (or, for an account without one, a sign-in from the last 5
 * minutes) and the authenticator code when two-factor is on. The server checks all of it
 * again; this only saves a round trip.
 *
 * `sessionFresh` is read when the page renders. If it goes stale while the page is open, the
 * server answers with the same "sign in again" message shown here.
 */
export function DeleteAccount({
	hasPassword,
	twoFactorEnabled,
	sessionFresh,
}: {
	hasPassword: boolean;
	twoFactorEnabled: boolean;
	sessionFresh: boolean;
}) {
	const [open, setOpen] = useState(false);
	const [confirm, setConfirm] = useState("");
	const [password, setPassword] = useState("");
	const [code, setCode] = useState("");
	const [error, setError] = useState<{ code?: string; message: string } | null>(null);
	const [pending, setPending] = useState(false);

	async function signInAgain() {
		await signOut();
		window.location.assign(`/sign-in?next=${encodeURIComponent("/settings/security")}`);
	}

	async function submit(e: React.FormEvent) {
		e.preventDefault();
		setError(null);
		const body = {
			confirm,
			password: hasPassword ? password : undefined,
			code: twoFactorEnabled ? code.replace(/\s/g, "") : undefined,
		};
		const refusal = deletionRequestRefusal(body, {
			hasPassword,
			twoFactorEnabled,
			// The server measures the session itself; here, "fresh" or "too old" is enough.
			sessionAgeMs: sessionFresh ? 0 : Number.POSITIVE_INFINITY,
		});
		if (refusal) {
			setError(refusal);
			return;
		}
		setPending(true);
		const r = await authClient.$fetch<{ deleted: true }>(ACCOUNT_DELETION_PATH, {
			method: "POST",
			body,
		});
		setPending(false);
		if (r.error) {
			setError({
				// `$fetch` does not type the server's code.
				code: (r.error as { code?: string }).code,
				message: r.error.message ?? "The account couldn't be deleted. Nothing was deleted.",
			});
			return;
		}
		window.location.assign("/");
	}

	// The field a refusal is about; any other message is about the whole request.
	const field = /CONFIRMATION/.test(error?.code ?? "")
		? "confirm"
		: hasPassword && /PASSWORD/.test(error?.code ?? "")
			? "password"
			: twoFactorEnabled && /TWO_FACTOR_CODE|TWO_FACTOR_LOCKED/.test(error?.code ?? "")
				? "code"
				: null;

	if (!open) {
		return (
			<div className="flex flex-col gap-3">
				<p className="text-sm text-muted-foreground">
					Deleting your account removes your profile, your sign-in methods and two-factor setup,
					your command-line sign-ins and your billing record, and cancels any subscription. It can't
					be undone.
				</p>
				<Button
					type="button"
					variant="destructive"
					className="self-start"
					onClick={() => setOpen(true)}
				>
					Delete account…
				</Button>
			</div>
		);
	}

	if (!hasPassword && !sessionFresh) {
		return (
			<div className="flex max-w-md flex-col gap-3">
				<p className="text-sm">
					Your account has no password, so sign in again first. Then come back here and delete it
					within 5 minutes.
				</p>
				<div className="flex gap-2">
					<Button type="button" onClick={signInAgain}>
						Sign in again
					</Button>
					<Button type="button" variant="outline" onClick={() => setOpen(false)}>
						Cancel
					</Button>
				</div>
			</div>
		);
	}

	return (
		<form onSubmit={submit} method="post" className="flex max-w-md flex-col gap-3">
			<p className="text-sm">
				This deletes the account and everything in it now. It can't be undone.
			</p>
			<Field
				label={`Type ${DELETE_CONFIRMATION_WORD} to confirm`}
				error={field === "confirm" && error?.message}
			>
				<Input
					id="delete-confirm"
					autoComplete="off"
					value={confirm}
					onChange={(e) => setConfirm(e.target.value)}
				/>
			</Field>
			{hasPassword && (
				<Field label="Your password" error={field === "password" && error?.message}>
					<Input
						id="delete-password"
						type="password"
						autoComplete="current-password"
						value={password}
						onChange={(e) => setPassword(e.target.value)}
					/>
				</Field>
			)}
			{twoFactorEnabled && (
				<Field
					label="Code from your authenticator app, or a backup code"
					error={field === "code" && error?.message}
				>
					<Input
						id="delete-code"
						autoComplete="one-time-code"
						className="font-mono tracking-widest"
						value={code}
						onChange={(e) => setCode(e.target.value)}
					/>
				</Field>
			)}
			{error && !field && <FormAlert>{error.message}</FormAlert>}
			<div className="flex gap-2">
				<Button type="submit" variant="destructive" disabled={pending}>
					{pending ? "Deleting…" : "Delete my account"}
				</Button>
				<Button type="button" variant="outline" onClick={() => setOpen(false)} disabled={pending}>
					Cancel
				</Button>
			</div>
		</form>
	);
}
