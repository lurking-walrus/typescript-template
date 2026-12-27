"use client";

import { Button, Input, Label } from "@kornorg/design-system";
import { useAction } from "next-safe-action/hooks";
import { useState } from "react";
import { setDisplayName } from "@/lib/profile/actions";

/** Change the display name. The same operation as `<cli> me set-name`. */
export function DisplayNameForm({ initialName }: { initialName: string }) {
	const [name, setName] = useState(initialName);
	const { execute, isPending, result } = useAction(setDisplayName);
	const error = result.serverError ?? result.validationErrors?.name?._errors?.[0];

	return (
		<form
			onSubmit={(e) => {
				e.preventDefault();
				execute({ name });
			}}
			className="flex flex-col gap-3"
		>
			<Label htmlFor="display-name">Display name</Label>
			<Input
				id="display-name"
				value={name}
				onChange={(e) => setName(e.target.value)}
				autoComplete="name"
				maxLength={100}
				required
			/>
			{error && (
				<p role="alert" className="text-sm text-destructive">
					{error}
				</p>
			)}
			{result.data && !isPending && (
				<p role="status" className="text-sm text-muted-foreground">
					Saved.
				</p>
			)}
			<Button type="submit" className="self-start" disabled={isPending}>
				{isPending ? "Saving…" : "Save"}
			</Button>
		</form>
	);
}
