import { z } from "zod/v4";
import type { HttpBinding } from "./endpoint";
import { OperationError } from "./errors";

/** Which interface is calling. `token` is a long-lived credential with no person present. */
export type Via = "web" | "mobile" | "cli" | "token";

/** Who is acting, and with which credential (a session or token id, never the secret). */
export type Actor = { userId: string; via: Via; credentialId: string };

/** What every caller supplies. An app extends it with whatever its operations need. */
export type OperationContext = { actor: Actor };

/**
 * What an operation does to stored data. One value rather than two booleans, so "read-only
 * and destructive" can't be written.
 *  - `read`: changes nothing.
 *  - `write`: adds or changes data in a way the person can undo.
 *  - `destructive`: removes something, or can't be undone. Callers ask before running it.
 */
export type Effect = "read" | "write" | "destructive";

export type RunOptions = {
	/** Check everything and report what would happen, without doing it. */
	dryRun?: boolean;
};

/**
 * A defined operation: a description any tool can read, plus `run`, the only way to call it.
 * The function that does the work is not reachable without the checks in front of it.
 */
export type Operation<
	Context extends OperationContext = OperationContext,
	Input extends z.ZodObject = z.ZodObject,
	Output extends z.ZodObject = z.ZodObject,
> = {
	/** Stable: `me.setName`. API clients, CLI commands and agent tools are named after it. */
	readonly name: string;
	/** For people and agents: what it does and when to use it. */
	readonly description: string;
	/** The scope that authorizes it, and the least role that scope accepts. */
	readonly scope: string;
	readonly role: string;
	readonly effect: Effect;
	readonly supportsDryRun: boolean;
	/** Its address in the API. Undefined means the API doesn't offer it. */
	readonly http?: HttpBinding;
	readonly input: Input;
	readonly output: Output;
	/**
	 * Validates the input, authorizes the caller, does the work and validates the result.
	 * `context` is null for a caller who isn't signed in. Throws an OperationError when the
	 * answer is no.
	 *
	 * Pass the input as it arrived: it is parsed here, and parsing twice breaks a schema that
	 * transforms its value.
	 */
	run(
		context: Context | null,
		input: z.input<Input>,
		options?: RunOptions,
	): Promise<z.output<Output>>;
};

/** An operation of any shape, for code that handles all of them. */
export type AnyOperation<Context extends OperationContext> = Operation<Context>;

export type AuthorizeRequest<Role extends string, Needs> = {
	/** Name of the operation being called. */
	operation: string;
	role: Role;
	effect: Effect;
	/** The validated input. Its type is what this scope needs to find in it. */
	input: Needs;
};

export type ScopeDefinition<
	Context extends OperationContext,
	Scoped extends Context,
	Role extends string,
	Needs,
> = {
	name: string;
	/** Every role this scope knows. Listing them makes a misspelled one a type error. */
	roles: readonly Role[];
	/**
	 * Decides whether the caller may run the operation, and returns the context its body gets.
	 * Throw an OperationError to refuse. This is the one place for that decision, whichever
	 * interface the call came from.
	 */
	authorize(context: Context, request: AuthorizeRequest<Role, Needs>): Scoped | Promise<Scoped>;
	/** Turns an app's own error class into an OperationError; undefined leaves it as a bug. */
	mapError?(error: unknown): OperationError | undefined;
};

export type OperationDefinition<
	Scoped,
	Role extends string,
	Input extends z.ZodObject,
	Output extends z.ZodObject,
> = {
	name: string;
	description: string;
	role: Role;
	effect: Effect;
	/**
	 * Its address in the API: `{ method: "DELETE", path: "/devices/{id}" }`. `{id}` is the input
	 * field `id`; the others are the query string of a GET or DELETE, or else the JSON body.
	 */
	http?: HttpBinding;
	input: Input;
	/** Fields that aren't listed here never leave the operation. */
	output: Output;
	run(context: Scoped, input: z.output<Input>): Promise<z.input<Output>>;
	/**
	 * What `run` would answer, without changing anything. Leaving it out means the operation
	 * refuses a dry run. It is a separate function so a dry run can't reach the writes in `run`.
	 */
	dryRun?(context: Scoped, input: z.output<Input>): Promise<z.input<Output>>;
};

/**
 * Creates `defineOperation` for one kind of access. An app has one scope per way of deciding
 * who may act: "any signed-in account", or "a member of the workspace the input names". A
 * scope that needs something from the input says so in `authorize`'s types, and an operation
 * whose input lacks it does not compile.
 *
 *   const defineOperation = defineScope({ name: "account", roles: ["user", "admin"], authorize });
 */
export function defineScope<
	Context extends OperationContext,
	Scoped extends Context,
	Role extends string,
	Needs,
>(scope: ScopeDefinition<Context, Scoped, Role, Needs>) {
	return function defineOperation<Input extends z.ZodObject, Output extends z.ZodObject>(
		definition: OperationDefinition<Scoped, Role, Input, Output> &
			(z.output<Input> extends Needs ? unknown : { input: z.ZodType<Needs> }),
	): Operation<Context, Input, Output> {
		const { name, description, role, effect, http, input, output } = definition;

		async function perform(
			context: Context | null,
			raw: unknown,
			options: RunOptions,
		): Promise<z.output<Output>> {
			if (!context)
				throw new OperationError("unauthenticated", "You must be signed in to do that.");

			const parsed = await input.safeParseAsync(raw);
			if (!parsed.success) {
				throw new OperationError("invalid", "Validation failed.", {
					issues: toIssues(parsed.error),
				});
			}
			const scoped = await scope.authorize(context, {
				operation: name,
				role,
				effect,
				input: parsed.data as Needs,
			});

			// A read changes nothing, so its dry run is the read itself.
			let work = definition.run;
			if (options.dryRun && effect !== "read") {
				if (!definition.dryRun) {
					throw new OperationError("invalid", `${name} doesn't support a dry run.`);
				}
				work = definition.dryRun;
			}
			const result = await output.safeParseAsync(await work(scoped, parsed.data));
			if (!result.success) {
				// Paths only: the values may be someone's data and this ends up in a log.
				const where = toIssues(result.error).map((issue) => issue.path || "(root)");
				throw new Error(`${name} returned a result its output schema refuses: ${where.join(", ")}`);
			}
			return result.data;
		}

		return Object.freeze({
			name,
			description,
			scope: scope.name,
			role,
			effect,
			supportsDryRun: effect === "read" || definition.dryRun !== undefined,
			http,
			input,
			output,
			async run(context: Context | null, raw: z.input<Input>, options: RunOptions = {}) {
				try {
					return await perform(context, raw, options);
				} catch (error) {
					if (error instanceof OperationError) throw error;
					throw scope.mapError?.(error) ?? error;
				}
			},
		});
	};
}

function toIssues(error: z.ZodError) {
	return error.issues.map((issue) => ({ path: issue.path.join("."), message: issue.message }));
}

/**
 * A point in time in an output schema: takes the `Date` a database returns, answers an ISO
 * string. A plain `z.date()` can't be described in JSON Schema, so it can't be in an output.
 */
export const timestamp = () =>
	z
		.date()
		.transform((date) => date.toISOString())
		.pipe(z.iso.datetime());
