"use client";

import { totpSecretFromUri, twoFactorErrorMessage } from "@kornorg/auth/client";
import { Button, Field, Input } from "@kornorg/design-system";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { renderSVG } from "uqr";
import { FormAlert } from "@/components/form-alert";
import { authClient } from "@/lib/auth-client";

type Purpose = "enable" | "disable" | "regenerate";
type Step =
	| { kind: "idle" }
	| { kind: "password"; purpose: Purpose }
	| { kind: "scan"; totpURI: string; backupCodes: string[] }
	| { kind: "codes"; backupCodes: string[]; justEnabled: boolean };

function BackupCodes({ codes }: { codes: string[] }) {
	const [copied, setCopied] = useState(false);
	const text = codes.join("\n");
	return (
		<div className="flex flex-col gap-2">
			<ul className="grid grid-cols-2 gap-1 rounded-md border border-border bg-muted p-3 font-mono text-sm">
				{codes.map((c) => (
					<li key={c}>{c}</li>
				))}
			</ul>
			<div className="flex gap-2">
				<Button
					type="button"
					variant="outline"
					onClick={async () => {
						await navigator.clipboard.writeText(text);
						setCopied(true);
					}}
				>
					{copied ? "Copied" : "Copy"}
				</Button>
				<Button variant="outline" asChild>
					<a
						download="backup-codes.txt"
						href={`data:text/plain;charset=utf-8,${encodeURIComponent(`Backup codes. Each works once.\n\n${text}\n`)}`}
					>
						Download
					</a>
				</Button>
			</div>
		</div>
	);
}

/**
 * Two-factor sign-in, set up or managed (ADR-0030). Enrolment is verify-before-enable:
 * scanning the QR code changes nothing until a code from the app is accepted, so giving up
 * half-way can't lock anyone out.
 *
 * `hasPassword` decides whether each step asks for the password: an account that signed up
 * with Google or Apple has none, and the server lets it manage two-factor without one.
 * `required` hides "Turn off" (the server refuses it too). `next`, when set, is where the
 * person goes once the backup codes are saved (the setup page).
 */
export function TwoFactorManager({
	enabled,
	hasPassword,
	required,
	next,
}: {
	enabled: boolean;
	hasPassword: boolean;
	required: boolean;
	next?: string;
}) {
	const router = useRouter();
	const [step, setStep] = useState<Step>({ kind: "idle" });
	const [password, setPassword] = useState("");
	const [code, setCode] = useState("");
	const [error, setError] = useState<string | null>(null);
	const [pending, setPending] = useState(false);

	const qr = useMemo(() => {
		if (step.kind !== "scan") return null;
		return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(renderSVG(step.totpURI))}`;
	}, [step]);

	function reset() {
		setStep({ kind: "idle" });
		setPassword("");
		setCode("");
		setError(null);
	}

	async function run(purpose: Purpose, pw: string | undefined) {
		setError(null);
		setPending(true);
		try {
			const body = pw ? { password: pw } : {};
			if (purpose === "enable") {
				const r = await authClient.twoFactor.enable(body as { password: string });
				if (r.error || !r.data || !("totpURI" in r.data) || !r.data.totpURI) {
					setError(r.error?.message ?? "Couldn't start setup. Try again.");
					return;
				}
				setStep({ kind: "scan", totpURI: r.data.totpURI, backupCodes: r.data.backupCodes ?? [] });
			} else if (purpose === "regenerate") {
				const r = await authClient.twoFactor.generateBackupCodes(body as { password: string });
				if (r.error || !r.data) {
					setError(r.error?.message ?? "Couldn't create new backup codes.");
					return;
				}
				setStep({ kind: "codes", backupCodes: r.data.backupCodes, justEnabled: false });
			} else {
				const r = await authClient.twoFactor.disable(body as { password: string });
				if (r.error) {
					setError(r.error.message ?? "Couldn't turn off two-factor sign-in.");
					return;
				}
				reset();
				router.refresh();
			}
			setPassword("");
		} finally {
			setPending(false);
		}
	}

	function start(purpose: Purpose) {
		if (hasPassword) setStep({ kind: "password", purpose });
		else void run(purpose, undefined);
	}

	async function verify(e: React.FormEvent) {
		e.preventDefault();
		if (step.kind !== "scan") return;
		setError(null);
		setPending(true);
		const r = await authClient.twoFactor.verifyTotp({ code: code.replace(/\s/g, "") });
		setPending(false);
		if (r.error) {
			setError(twoFactorErrorMessage(r.error.code, false));
			return;
		}
		setCode("");
		setStep({ kind: "codes", backupCodes: step.backupCodes, justEnabled: true });
	}

	// The steps with a field put the message on it.
	const errorLine = error && <FormAlert>{error}</FormAlert>;

	if (step.kind === "password") {
		const label =
			step.purpose === "enable"
				? "Continue"
				: step.purpose === "regenerate"
					? "Create new codes"
					: "Turn off two-factor";
		return (
			<form
				onSubmit={(e) => {
					e.preventDefault();
					void run(step.purpose, password);
				}}
				method="post"
				className="flex max-w-sm flex-col gap-3"
			>
				<Field
					label="Confirm your password"
					help={
						step.purpose === "regenerate"
							? "Your current backup codes stop working as soon as new ones are created."
							: undefined
					}
					error={error}
				>
					<Input
						id="two-factor-password"
						type="password"
						autoComplete="current-password"
						value={password}
						onChange={(e) => setPassword(e.target.value)}
						required
					/>
				</Field>
				<div className="flex gap-2">
					<Button type="submit" disabled={pending}>
						{pending ? "Checking…" : label}
					</Button>
					<Button type="button" variant="outline" onClick={reset}>
						Cancel
					</Button>
				</div>
			</form>
		);
	}

	if (step.kind === "scan") {
		const secret = totpSecretFromUri(step.totpURI);
		return (
			<form onSubmit={verify} method="post" className="flex max-w-md flex-col gap-3">
				<p className="text-sm">
					1. Scan this with an authenticator app (1Password, Google Authenticator, Authy, the
					Passwords app on iPhone).
				</p>
				{qr && (
					// biome-ignore lint/performance/noImgElement: a generated data: URI, nothing for next/image to optimise
					<img
						src={qr}
						alt="QR code for your authenticator app"
						width={180}
						height={180}
						className="rounded-md border border-border bg-white"
					/>
				)}
				{secret && (
					<p className="text-xs text-muted-foreground">
						Can&apos;t scan it? Enter this key instead:{" "}
						<code className="break-all font-mono text-foreground">{secret}</code>
					</p>
				)}
				<Field
					label="2. Enter the 6-digit code the app shows. Nothing changes until it is accepted."
					error={error}
				>
					<Input
						id="two-factor-verify"
						className="font-mono tracking-widest"
						inputMode="numeric"
						autoComplete="one-time-code"
						placeholder="123456"
						value={code}
						onChange={(e) => setCode(e.target.value)}
						required
					/>
				</Field>
				<div className="flex gap-2">
					<Button type="submit" disabled={pending}>
						{pending ? "Checking…" : "Verify and turn on"}
					</Button>
					<Button type="button" variant="outline" onClick={reset}>
						Cancel
					</Button>
				</div>
			</form>
		);
	}

	if (step.kind === "codes") {
		return (
			<div className="flex max-w-md flex-col gap-3">
				{step.justEnabled && (
					<p role="status" className="text-sm font-medium">
						Two-factor sign-in is on.
					</p>
				)}
				<p className="text-sm">
					Save these backup codes somewhere safe, such as a password manager. Each one signs you in
					once if you lose your phone. <strong>They won&apos;t be shown again.</strong>
				</p>
				<BackupCodes codes={step.backupCodes} />
				<Button
					type="button"
					className="self-start"
					onClick={() => {
						if (next) {
							// Full navigation: every server component must see two-factor as on.
							window.location.assign(next);
							return;
						}
						reset();
						router.refresh();
					}}
				>
					I&apos;ve saved them
				</Button>
			</div>
		);
	}

	return enabled ? (
		<div className="flex flex-col gap-3">
			<p className="text-sm">
				<strong>On.</strong> Signing in asks for a code from your authenticator app, after a
				password and after Google or Apple too.
			</p>
			{errorLine}
			<div className="flex flex-wrap gap-2">
				<Button
					type="button"
					variant="outline"
					disabled={pending}
					onClick={() => start("regenerate")}
				>
					New backup codes
				</Button>
				{!required && (
					<Button
						type="button"
						variant="outline"
						disabled={pending}
						onClick={() => start("disable")}
					>
						Turn off
					</Button>
				)}
			</div>
			{required && (
				<p className="text-xs text-muted-foreground">
					Two-factor sign-in is required for every account here, so it can&apos;t be turned off.
				</p>
			)}
		</div>
	) : (
		<div className="flex flex-col gap-3">
			<p className="text-sm text-muted-foreground">
				Add a second step to signing in: a 6-digit code from an authenticator app on your phone. It
				applies to password, Google and Apple sign-in alike.
			</p>
			{!hasPassword && (
				<p className="text-xs text-muted-foreground">
					You signed in with Google or Apple, so there is no password to confirm. Being signed in is
					enough to set this up.
				</p>
			)}
			{errorLine}
			<Button
				type="button"
				className="self-start"
				disabled={pending}
				onClick={() => start("enable")}
			>
				Set up two-factor sign-in
			</Button>
		</div>
	);
}
