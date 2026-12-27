"use client";

import {
	MIN_PASSWORD_LENGTH,
	passwordError,
	passwordScore,
	STRENGTH_LABELS,
} from "@app/shared/password";
import { Button, Checkbox, Input, Label } from "@kornorg/design-system";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { LEGAL_VERSION } from "@/content/legal/config";
import { env } from "@/env";
import { TWO_FACTOR_PAGE } from "@/lib/auth/two-factor-page";
import { signIn, signUp } from "@/lib/auth-client";

const AFTER_AUTH = "/dashboard";
const BAR_COLORS = ["bg-red-500", "bg-red-500", "bg-amber-500", "bg-lime-500", "bg-green-600"];

function StrengthBar({ score }: { score: number }) {
	return (
		<div className="mt-1 flex gap-1" aria-hidden>
			{[0, 1, 2, 3].map((i) => (
				<div
					key={i}
					className={`h-1 flex-1 rounded-full ${i < score ? BAR_COLORS[score] : "bg-muted"}`}
				/>
			))}
		</div>
	);
}

/** Better Auth's error codes on a failed social sign-in, in words a person can act on. */
function socialErrorMessage(code: string | null): string | null {
	switch (code) {
		case null:
			return null;
		case "signup_disabled":
			return "There's no account for that address yet. Create one on the sign-up page.";
		case "account_not_linked":
			return "An account with this email exists, but its email isn't verified yet. Sign in with your password and verify it first.";
		case "email_not_verified":
			return "That provider hasn't verified the email address, so it can't be used here.";
		case "access_denied":
			return "Sign-in was cancelled.";
		default:
			return "That sign-in didn't work. Try again.";
	}
}

function OAuthButtons({
	next,
	isSignUp,
	agreedToTerms,
	inviteCode,
	onError,
}: {
	next: string;
	isSignUp: boolean;
	agreedToTerms: boolean;
	inviteCode: string;
	onError: (message: string) => void;
}) {
	const anyEnabled = env.NEXT_PUBLIC_GOOGLE_ENABLED || env.NEXT_PUBLIC_APPLE_ENABLED;
	if (!anyEnabled) return null;
	// Signing in never creates an account. Signing up does, only after the Terms checkbox, and
	// the server checks the same switch, invitation and consent as for the email form.
	const blocked = isSignUp && !agreedToTerms;

	async function social(provider: "google" | "apple") {
		const result = await signIn.social({
			provider,
			callbackURL: next,
			errorCallbackURL: isSignUp ? "/sign-up" : "/sign-in",
			...(isSignUp
				? {
						requestSignUp: true,
						additionalData: {
							legalAcceptedVersion: LEGAL_VERSION,
							...(inviteCode ? { inviteCode } : {}),
						},
					}
				: {}),
		});
		if (result?.error) onError(result.error.message ?? "That sign-in didn't work. Try again.");
	}

	return (
		<div className="flex flex-col gap-3">
			<div className="flex flex-col gap-2">
				{env.NEXT_PUBLIC_GOOGLE_ENABLED && (
					<Button
						type="button"
						variant="outline"
						disabled={blocked}
						onClick={() => social("google")}
					>
						Continue with Google
					</Button>
				)}
				{env.NEXT_PUBLIC_APPLE_ENABLED && (
					<Button
						type="button"
						variant="outline"
						disabled={blocked}
						onClick={() => social("apple")}
					>
						Continue with Apple
					</Button>
				)}
				{blocked && (
					<span className="text-xs text-muted-foreground">
						Agree to the Terms below to sign up with Google or Apple.
					</span>
				)}
			</div>
			<div className="flex items-center gap-3 text-xs text-muted-foreground">
				<span className="h-px flex-1 bg-border" />
				or
				<span className="h-px flex-1 bg-border" />
			</div>
		</div>
	);
}

export function AuthForm({ mode }: { mode: "sign-in" | "sign-up" }) {
	const router = useRouter();
	const searchParams = useSearchParams();
	const isSignUp = mode === "sign-up";
	const nextParam = searchParams.get("next");
	// Same-origin paths only: "//host" and "/\\host" would leave the site.
	const next =
		nextParam?.startsWith("/") && !nextParam.startsWith("//") && !nextParam.startsWith("/\\")
			? nextParam
			: AFTER_AUTH;
	// Keep the destination when switching between sign-in and sign-up, so a
	// flow that sent the person here (like `<cli> login`) resumes after either.
	const carry = next === AFTER_AUTH ? "" : `?next=${encodeURIComponent(next)}`;

	const [name, setName] = useState("");
	const [email, setEmail] = useState("");
	const [password, setPassword] = useState("");
	const [confirm, setConfirm] = useState("");
	const [agreedToTerms, setAgreedToTerms] = useState(false);
	const [error, setError] = useState<string | null>(() =>
		socialErrorMessage(searchParams.get("error")),
	);
	// An invitation link carries the code in the fragment, so it never reaches a server log.
	const [inviteCode, setInviteCode] = useState("");
	useEffect(() => {
		const code = new URLSearchParams(window.location.hash.slice(1)).get("invite");
		if (code) setInviteCode(code);
	}, []);
	const [unverified, setUnverified] = useState(false);
	const [pending, setPending] = useState(false);

	const pwError = isSignUp && password ? passwordError(password) : null;
	const confirmError =
		isSignUp && confirm && password !== confirm ? "Passwords don't match." : null;
	const score = passwordScore(password);
	const blockSignUp =
		isSignUp &&
		(pwError !== null || confirmError !== null || !password || !confirm || !name || !agreedToTerms);

	async function onSubmit(e: React.FormEvent) {
		e.preventDefault();
		setError(null);
		setUnverified(false);
		if (isSignUp) {
			const firstErr =
				(!name ? "Enter your name." : null) ||
				passwordError(password) ||
				(password !== confirm ? "Passwords don't match." : null) ||
				(!agreedToTerms ? "You must agree to the Terms of Service and Privacy Policy." : null);
			if (firstErr) {
				setError(firstErr);
				return;
			}
		}
		setPending(true);
		const result = isSignUp
			? await signUp.email({
					email,
					password,
					name,
					callbackURL: next,
					legalAcceptedVersion: LEGAL_VERSION,
					legalAcceptedAt: new Date(),
					...(inviteCode ? { inviteCode } : {}),
				} as Parameters<typeof signUp.email>[0])
			: await signIn.email({ email, password });
		setPending(false);
		if (result.error) {
			// In production, signing in unverified is rejected with EMAIL_NOT_VERIFIED
			// — and `sendOnSignIn` (src/lib/auth.ts) has just emailed a fresh link.
			// Surface that instead of a bare error, with a resend fallback.
			if (result.error.code === "EMAIL_NOT_VERIFIED") {
				setUnverified(true);
			} else {
				setError(result.error.message ?? "Something went wrong.");
			}
			return;
		}
		// A two-factor account gets no session yet: the code step finishes the sign-in.
		if (result.data && "twoFactorRedirect" in result.data && result.data.twoFactorRedirect) {
			router.push(`${TWO_FACTOR_PAGE}?next=${encodeURIComponent(next)}`);
			return;
		}
		router.push(next);
		router.refresh();
	}

	return (
		<div className="flex flex-col gap-5">
			<OAuthButtons
				next={next}
				isSignUp={isSignUp}
				agreedToTerms={agreedToTerms}
				inviteCode={inviteCode}
				onError={setError}
			/>
			<form method="post" onSubmit={onSubmit} className="flex flex-col gap-4">
				{isSignUp && (
					<div className="flex flex-col gap-1.5">
						<Label htmlFor="name">Name</Label>
						<Input
							id="name"
							name="name"
							value={name}
							onChange={(e) => setName(e.target.value)}
							autoComplete="name"
							required
						/>
					</div>
				)}
				<div className="flex flex-col gap-1.5">
					<Label htmlFor="email">Email</Label>
					<Input
						id="email"
						name="email"
						type="email"
						value={email}
						onChange={(e) => setEmail(e.target.value)}
						autoComplete="email"
						required
					/>
				</div>
				<div className="flex flex-col gap-1.5">
					<div className="flex items-center justify-between">
						<Label htmlFor="password">Password</Label>
						{!isSignUp && (
							<Link
								href="/forgot-password"
								className="text-xs text-muted-foreground hover:text-foreground hover:underline"
							>
								Forgot?
							</Link>
						)}
					</div>
					<Input
						id="password"
						name="password"
						type="password"
						value={password}
						onChange={(e) => setPassword(e.target.value)}
						autoComplete={isSignUp ? "new-password" : "current-password"}
						minLength={isSignUp ? MIN_PASSWORD_LENGTH : undefined}
						required
					/>
					{isSignUp && password && (
						<>
							<StrengthBar score={score} />
							{pwError ? (
								<span className="text-xs text-destructive">{pwError}</span>
							) : (
								<span className="text-xs text-muted-foreground">
									{STRENGTH_LABELS[score]} · at least {MIN_PASSWORD_LENGTH} characters
								</span>
							)}
						</>
					)}
				</div>
				{isSignUp && (
					<div className="flex flex-col gap-1.5">
						<Label htmlFor="confirm">Confirm password</Label>
						<Input
							id="confirm"
							name="confirm"
							type="password"
							value={confirm}
							onChange={(e) => setConfirm(e.target.value)}
							autoComplete="new-password"
							required
						/>
						{confirmError && <span className="text-xs text-destructive">{confirmError}</span>}
					</div>
				)}
				{isSignUp && !env.NEXT_PUBLIC_SIGNUP_ENABLED && (
					<div className="flex flex-col gap-1.5">
						<Label htmlFor="invite">Invitation code</Label>
						<Input
							id="invite"
							name="invite"
							value={inviteCode}
							onChange={(e) => setInviteCode(e.target.value)}
							autoComplete="off"
							placeholder="ABCDE-FGHJK-MNPQR-STVWX"
						/>
						<span className="text-xs text-muted-foreground">
							Sign-up is by invitation. Your invitation link fills this in.
						</span>
					</div>
				)}
				{isSignUp && (
					<div className="flex items-start gap-2">
						<Checkbox
							id="agree-to-terms"
							className="mt-0.5"
							checked={agreedToTerms}
							onCheckedChange={(v) => setAgreedToTerms(v === true)}
							required
						/>
						<Label
							htmlFor="agree-to-terms"
							className="text-xs font-normal leading-relaxed text-muted-foreground"
						>
							I agree to the{" "}
							<Link href="/terms" target="_blank" className="underline underline-offset-2">
								Terms of Service
							</Link>{" "}
							and{" "}
							<Link href="/privacy" target="_blank" className="underline underline-offset-2">
								Privacy Policy
							</Link>
							.
						</Label>
					</div>
				)}
				{error && <p className="text-sm text-destructive">{error}</p>}
				{unverified && (
					<p className="text-sm text-muted-foreground">
						Your email isn't verified yet. We've sent a new verification link to your inbox.{" "}
						<Link href="/verify-email" className="font-medium text-foreground hover:underline">
							Resend
						</Link>
					</p>
				)}
				<Button type="submit" disabled={pending || blockSignUp}>
					{pending ? "Please wait…" : isSignUp ? "Create account" : "Sign in"}
				</Button>
			</form>
			<p className="text-center text-sm text-muted-foreground">
				{isSignUp ? (
					<>
						Already have an account?{" "}
						<Link href={`/sign-in${carry}`} className="font-medium text-foreground hover:underline">
							Sign in
						</Link>
					</>
				) : (
					<>
						Need an account?{" "}
						<Link href={`/sign-up${carry}`} className="font-medium text-foreground hover:underline">
							Sign up
						</Link>
					</>
				)}
			</p>
		</div>
	);
}
