"use client";

import {
	MIN_PASSWORD_LENGTH,
	passwordError,
	passwordScore,
	STRENGTH_LABELS,
} from "@app/shared/password";
import {
	googleSignUpBody,
	safeNextPath,
	socialErrorMessage,
	TWO_FACTOR_PAGE,
} from "@kornorg/auth/client";
import { GoogleButton } from "@kornorg/auth/google-button";
import { ConnectPrompt, usePendingSignInMethod } from "@kornorg/auth/sign-in-methods";
import { Button, Checkbox, Field, Input, Label } from "@kornorg/design-system";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { FormAlert } from "@/components/form-alert";
import { LEGAL_VERSION } from "@/content/legal/config";
import { env } from "@/env";
import { APP_TITLE } from "@/lib/app-identity";
import { finishConnecting } from "@/lib/auth/finish-connecting";
import { signIn, signUp } from "@/lib/auth-client";

const AFTER_AUTH = "/dashboard";
// Google refused to sign in to an account that already exists with this address.
const NOT_LINKED = "account_not_linked";
// Status tokens, never the brand. The number of filled bars and the word under them say the same
// thing without colour.
const BAR_COLORS = ["bg-destructive", "bg-destructive", "bg-warning", "bg-success", "bg-success"];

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

function OAuthButtons({
	google,
	next,
	isSignUp,
	agreedToTerms,
	inviteCode,
	carry,
	onError,
}: {
	/** Decided on the server, from the credentials the server signs in with. */
	google: boolean;
	next: string;
	isSignUp: boolean;
	agreedToTerms: boolean;
	inviteCode: string;
	/** The `?next=` query to keep, so a refusal comes back with the destination. */
	carry: string;
	onError: (message: string) => void;
}) {
	if (!google && !env.NEXT_PUBLIC_APPLE_ENABLED) return null;
	// Signing in never creates an account. Signing up does, only after the Terms checkbox, and
	// the server checks the same switch, invitation and consent as for the email form.
	const blocked = isSignUp && !agreedToTerms;
	const providers = [google && "Google", env.NEXT_PUBLIC_APPLE_ENABLED && "Apple"]
		.filter(Boolean)
		.join(" or ");
	const callbacks = {
		callbackURL: next,
		errorCallbackURL: `${isSignUp ? "/sign-up" : "/sign-in"}${carry}`,
	};
	const signUpBody = googleSignUpBody({ legalVersion: LEGAL_VERSION, inviteCode, ...callbacks });

	async function social(provider: "google" | "apple") {
		const { requestSignUp, additionalData } = signUpBody;
		const result = await signIn.social({
			provider,
			...callbacks,
			...(isSignUp ? { requestSignUp, additionalData } : {}),
		});
		if (result?.error) onError(result.error.message ?? "That sign-in didn't work. Try again.");
	}

	return (
		<div className="flex flex-col gap-3">
			<div className="flex flex-col gap-2">
				{google && (
					<GoogleButton
						mode={isSignUp ? "sign-up" : "sign-in"}
						disabled={blocked}
						onClick={() => social("google")}
					/>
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
						Agree to the Terms below to sign up with {providers}.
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

export function AuthForm({ mode, google }: { mode: "sign-in" | "sign-up"; google: boolean }) {
	const router = useRouter();
	const searchParams = useSearchParams();
	const isSignUp = mode === "sign-up";
	// Same-origin paths only.
	const next = safeNextPath(searchParams.get("next"), AFTER_AUTH);
	// Keep the destination when switching between sign-in and sign-up, so a
	// flow that sent the person here (like `<cli> login`) resumes after either.
	const carry = next === AFTER_AUTH ? "" : `?next=${encodeURIComponent(next)}`;

	const [name, setName] = useState("");
	const [email, setEmail] = useState("");
	const [password, setPassword] = useState("");
	const [confirm, setConfirm] = useState("");
	const [agreedToTerms, setAgreedToTerms] = useState(false);
	const refusal = searchParams.get("error");
	// `ConnectPrompt` words this one: it asks the server whether a connection is waiting.
	const notLinked = refusal === NOT_LINKED ? refusal : null;
	const [error, setError] = useState<string | null>(() =>
		notLinked ? null : socialErrorMessage(refusal),
	);
	// The password is asked on the sign-in page, so someone refused on sign-up goes there.
	const waiting = usePendingSignInMethod(isSignUp ? refusal : null);
	useEffect(() => {
		if (!waiting) return;
		const query = new URLSearchParams({ error: NOT_LINKED });
		if (next !== AFTER_AUTH) query.set("next", next);
		router.replace(`/sign-in?${query}`);
	}, [waiting, next, router]);
	// An invitation link carries the code in the fragment, so it never reaches a server log.
	const [inviteCode, setInviteCode] = useState("");
	useEffect(() => {
		const code = new URLSearchParams(window.location.hash.slice(1)).get("invite");
		if (code) setInviteCode(code);
	}, []);
	const [unverified, setUnverified] = useState(false);
	const [pending, setPending] = useState(false);
	// Set after a sign-up that has to verify the address first (production): there is no session
	// yet, so going on to the app would only bounce to sign-in with no word about the email.
	const [checkEmailFor, setCheckEmailFor] = useState<string | null>(null);
	// The form, and the focused button with it, goes away: move focus to what replaced it.
	const focusOnMount = useCallback((element: HTMLElement | null) => element?.focus(), []);

	const pwError = isSignUp && password ? passwordError(password) : null;
	const confirmError =
		isSignUp && confirm && password !== confirm ? "Passwords don't match." : null;
	const score = passwordScore(password);
	const blockSignUp =
		isSignUp &&
		(pwError !== null || confirmError !== null || !password || !confirm || !name || !agreedToTerms);

	// Why "Create account" is disabled, in the order of the form.
	const blockReason = !blockSignUp
		? null
		: !name
			? "Enter your name to create your account."
			: !password
				? `Choose a password of at least ${MIN_PASSWORD_LENGTH} characters.`
				: pwError
					? "Choose a stronger password to create your account."
					: !confirm
						? "Confirm your password to create your account."
						: confirmError
							? "Make both passwords match to create your account."
							: "Agree to the Terms to create your account.";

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
		if (result.error) {
			setPending(false);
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
		// Someone who came from Google to a password account: connect it on the way.
		if (!isSignUp && (await finishConnecting(next))) return;
		setPending(false);
		if (isSignUp && !result.data?.token) {
			setCheckEmailFor(email.trim());
			return;
		}
		router.push(next);
		router.refresh();
	}

	if (checkEmailFor) {
		// The same words whether or not the address already has an account: the server answers
		// both alike, so this page never reveals that one exists.
		return (
			<div className="flex flex-col gap-3 text-sm">
				<h2 ref={focusOnMount} tabIndex={-1} className="font-medium outline-none">
					Check your email
				</h2>
				<p className="break-words text-muted-foreground">
					We sent a link to {checkEmailFor}. Open it to finish creating your account.
				</p>
				<p className="text-muted-foreground">
					No email?{" "}
					<Link href="/verify-email" className="font-medium text-foreground hover:underline">
						Send a new link
					</Link>
					, or{" "}
					<Link href={`/sign-in${carry}`} className="font-medium text-foreground hover:underline">
						sign in
					</Link>{" "}
					if you already have an account.
				</p>
			</div>
		);
	}

	return (
		<div className="flex flex-col gap-5">
			<ConnectPrompt
				appName={APP_TITLE}
				errorCode={notLinked}
				className="rounded-md border border-border bg-muted px-3 py-2 text-sm"
				errorClassName="package-error"
			/>
			<OAuthButtons
				google={google}
				next={next}
				isSignUp={isSignUp}
				agreedToTerms={agreedToTerms}
				inviteCode={inviteCode}
				carry={carry}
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
				{isSignUp ? (
					<>
						<Field
							label="Password"
							help={
								password ? (
									<>
										<StrengthBar score={score} />
										{!pwError && (
											<span className="text-xs">
												{STRENGTH_LABELS[score]} · at least {MIN_PASSWORD_LENGTH} characters
											</span>
										)}
									</>
								) : undefined
							}
							error={pwError}
						>
							<Input
								id="password"
								name="password"
								type="password"
								value={password}
								onChange={(e) => setPassword(e.target.value)}
								autoComplete="new-password"
								minLength={MIN_PASSWORD_LENGTH}
								required
							/>
						</Field>
						<Field label="Confirm password" error={confirmError}>
							<Input
								id="confirm"
								name="confirm"
								type="password"
								value={confirm}
								onChange={(e) => setConfirm(e.target.value)}
								autoComplete="new-password"
								required
							/>
						</Field>
					</>
				) : (
					<div className="flex flex-col gap-1.5">
						<div className="flex items-center justify-between">
							<Label htmlFor="password">Password</Label>
							<Link
								href="/forgot-password"
								className="text-xs text-muted-foreground hover:text-foreground hover:underline"
							>
								Forgot?
							</Link>
						</div>
						<Input
							id="password"
							name="password"
							type="password"
							value={password}
							onChange={(e) => setPassword(e.target.value)}
							autoComplete="current-password"
							required
						/>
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
				{error && <FormAlert>{error}</FormAlert>}
				{unverified && (
					<FormAlert kind="warning" role="alert">
						Your email isn't verified yet. We've sent a new verification link to your inbox.{" "}
						<Link href="/verify-email" className="font-medium underline underline-offset-2">
							Resend
						</Link>
					</FormAlert>
				)}
				<Button
					type="submit"
					disabled={pending || blockSignUp}
					aria-describedby={blockReason ? "sign-up-blocked" : undefined}
				>
					{pending ? "Please wait…" : isSignUp ? "Create account" : "Sign in"}
				</Button>
				{blockReason && (
					<p id="sign-up-blocked" className="-mt-2 text-center text-xs text-muted-foreground">
						{blockReason}
					</p>
				)}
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
