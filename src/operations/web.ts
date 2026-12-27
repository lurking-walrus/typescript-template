import type { Operation } from "@kornorg/operations";
import { revalidatePath } from "next/cache";
import type { z } from "zod/v4";
import { roleOf } from "@/lib/auth/roles";
import { getSession } from "@/lib/auth/session";
import { twoFactorIsOn } from "@/lib/auth/two-factor-policy";
import { actionClient } from "@/lib/safe-action";
import type { AppContext } from "./scope";

/** The Next.js side of operations. Operations never import this; pages and actions do. */

/** The browser session as an operation context, or null when signed out. */
export async function webContext(): Promise<AppContext | null> {
	const current = await getSession();
	if (!current?.user) return null;
	const { user, session } = current;
	return {
		actor: { userId: user.id, via: "web", credentialId: session.id },
		user: {
			id: user.id,
			name: user.name,
			email: user.email,
			role: roleOf(user),
			twoFactorEnabled: twoFactorIsOn(user),
		},
	};
}

/**
 * A server action that runs an operation, then refreshes the pages that show its data. Export
 * it from a "use server" file:
 *
 *   export const setDisplayName = operationAction(setMyName, { revalidate: ["/dashboard"] });
 *
 * The operation does the sign-in, two-factor and role checks. The schema is given to the
 * action client too, so a form gets `validationErrors` per field.
 */
export function operationAction<Input extends z.ZodObject, Output extends z.ZodObject>(
	operation: Operation<AppContext, Input, Output>,
	options: { revalidate?: string[] } = {},
) {
	return actionClient.schema(operation.input).action(async ({ clientInput }) => {
		try {
			// The input as sent: `run` parses it, and parsing twice breaks transforms.
			return await operation.run(await webContext(), clientInput as z.input<Input>);
		} finally {
			// Also after a failure: "already gone" means the page is out of date.
			for (const path of options.revalidate ?? []) revalidatePath(path);
		}
	});
}
