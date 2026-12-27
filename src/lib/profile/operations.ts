import { OperationError } from "@kornorg/operations";
import { eq } from "drizzle-orm";
import { z } from "zod/v4";
import { db } from "@/db";
import { user } from "@/db/schema";
import { defineOperation } from "@/operations/scope";

/** The signed-in person's profile: the smallest example of a read and a write (ADR-0033). */

const profileOutput = z.object({
	user: z.object({
		id: z.string(),
		name: z.string(),
		email: z.string(),
		emailVerified: z.boolean(),
	}),
});

async function readProfile(userId: string): Promise<z.input<typeof profileOutput>> {
	const [row] = await db
		.select({
			id: user.id,
			name: user.name,
			email: user.email,
			emailVerified: user.emailVerified,
		})
		.from(user)
		.where(eq(user.id, userId))
		.limit(1);
	if (!row) throw new OperationError("not_found", "Account not found.");
	return { user: row };
}

export const getMe = defineOperation({
	name: "me.get",
	description:
		"Get the signed-in user's profile: id, name, email and whether the email is verified.",
	role: "user",
	effect: "read",
	http: { method: "GET", path: "/me" },
	input: z.object({}),
	output: profileOutput,
	run: ({ actor }) => readProfile(actor.userId),
});

export const setMyName = defineOperation({
	name: "me.setName",
	description: "Change the signed-in user's display name. Returns the updated profile.",
	role: "user",
	effect: "write",
	http: { method: "PATCH", path: "/me" },
	input: z.object({
		name: z.string().trim().min(1, "Enter a name.").max(100, "Use at most 100 characters."),
	}),
	output: profileOutput,
	async run({ actor }, { name }) {
		await db.update(user).set({ name, updatedAt: new Date() }).where(eq(user.id, actor.userId));
		return readProfile(actor.userId);
	},
	async dryRun({ actor }, { name }) {
		const current = await readProfile(actor.userId);
		return { user: { ...current.user, name } };
	},
});
