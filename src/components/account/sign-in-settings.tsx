"use client";

import { SignInMethods } from "@kornorg/auth/sign-in-methods";
import { buttonVariants } from "@kornorg/design-system";
import { SIGN_IN_METHODS_PAGE } from "@/lib/auth/finish-connecting";

const muted = "text-sm text-muted-foreground";

/** The profile page's sign-in methods: a password, and Google (from `@kornorg/auth`). */
export function SignInSettings({ errorCode }: { errorCode: string | null }) {
	return (
		<SignInMethods
			callbackURL={SIGN_IN_METHODS_PAGE}
			errorCode={errorCode}
			classNames={{
				root: "flex flex-col gap-5",
				row: "flex flex-col items-start gap-2",
				name: "text-sm font-medium",
				status: `${muted} -mt-2`,
				text: muted,
				error: "text-sm text-destructive",
				form: "flex w-full max-w-xs flex-col items-stretch gap-2",
				label: "flex flex-col gap-1.5 text-sm font-medium",
				input: "h-9 w-full rounded-md border border-input bg-background px-3 text-sm",
				button: buttonVariants({ variant: "primary" }),
				secondaryButton: buttonVariants({ variant: "outline" }),
			}}
		/>
	);
}
