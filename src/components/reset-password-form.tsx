"use client";

import { MIN_PASSWORD_LENGTH, passwordError } from "@app/shared/password";
import { Button, Field, Input } from "@kornorg/design-system";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { FormAlert } from "@/components/form-alert";
import { authClient } from "@/lib/auth-client";

/**
 * Reset-password form. The token is read on the server (from the page's
 * `searchParams`) and passed in as a prop — deliberately NOT via
 * `useSearchParams()`. A client page that reads search params renders a
 * client-only shell, which paints blank under the production strict-nonce CSP;
 * taking the token as a prop keeps the form in the server-rendered HTML.
 */
export function ResetPasswordForm({ token }: { token: string | null }) {
	const router = useRouter();
	const [password, setPassword] = useState("");
	const [confirm, setConfirm] = useState("");
	// `field` is the input at fault; without one the message is about the whole request.
	const [error, setError] = useState<{ field?: "password" | "confirm"; message: string } | null>(
		null,
	);
	const [pending, setPending] = useState(false);

	if (!token) {
		return (
			<div className="flex flex-col gap-4">
				<FormAlert>This reset link is invalid or has expired.</FormAlert>
				<Link href="/forgot-password" className="text-sm font-medium hover:underline">
					Request a new link
				</Link>
			</div>
		);
	}

	async function onSubmit(e: React.FormEvent) {
		e.preventDefault();
		setError(null);
		const weak = passwordError(password);
		if (weak) {
			setError({ field: "password", message: weak });
			return;
		}
		if (password !== confirm) {
			setError({ field: "confirm", message: "Passwords don't match." });
			return;
		}
		setPending(true);
		// Narrowed by the `if (!token)` guard above, but TS can't see that inside
		// this closure — cast to satisfy the type.
		const res = await authClient.resetPassword({ newPassword: password, token: token as string });
		setPending(false);
		if (res.error) {
			setError({ message: res.error.message ?? "Could not reset password." });
			return;
		}
		router.push("/sign-in");
	}

	return (
		<form method="post" onSubmit={onSubmit} className="flex flex-col gap-4">
			<Field
				label="New password"
				help={`At least ${MIN_PASSWORD_LENGTH} characters.`}
				error={error?.field === "password" && error.message}
			>
				<Input
					type="password"
					value={password}
					onChange={(e) => setPassword(e.target.value)}
					autoComplete="new-password"
					minLength={MIN_PASSWORD_LENGTH}
					required
				/>
			</Field>
			<Field label="Confirm new password" error={error?.field === "confirm" && error.message}>
				<Input
					type="password"
					value={confirm}
					onChange={(e) => setConfirm(e.target.value)}
					autoComplete="new-password"
					required
				/>
			</Field>
			{error && !error.field && <FormAlert>{error.message}</FormAlert>}
			<Button type="submit" disabled={pending}>
				{pending ? "Saving…" : "Reset password"}
			</Button>
			<Link href="/sign-in" className="text-center text-sm text-muted-foreground hover:underline">
				Back to sign in
			</Link>
		</form>
	);
}
