import { describe, expect, expectTypeOf, it, vi } from "vitest";
import { z } from "zod/v4";
import {
	type Actor,
	type AuthorizeRequest,
	createRegistry,
	defineScope,
	type OperationContext,
	OperationError,
	timestamp,
	toolName,
} from ".";
import { registryProblems } from "./testing";

/**
 * The generic part, exercised with a made-up app that needs more than the template's own
 * profile does: a second scope with ranked roles, many ids at once and a dry run.
 */

const RANK = { viewer: 0, member: 1, owner: 2 } as const;
type Role = keyof typeof RANK;
type Context = OperationContext;
type InWorkspace = Context & { workspace: { id: string; role: Role } };

const MEMBERS: Record<string, Record<string, Role>> = {
	acme: { ada: "owner", bob: "viewer" },
	other: { eve: "owner" },
};

class MissingRow extends Error {}

const defineWorkspaceOperation = defineScope({
	name: "workspace",
	roles: ["viewer", "member", "owner"],
	authorize(
		context: Context,
		{ role, input }: AuthorizeRequest<Role, { workspace: string }>,
	): InWorkspace {
		const held = MEMBERS[input.workspace]?.[context.actor.userId];
		if (!held) throw new OperationError("not_found", "Workspace not found.");
		if (RANK[held] < RANK[role]) throw new OperationError("forbidden", "Ask an owner.");
		return { ...context, workspace: { id: input.workspace, role: held } };
	},
	mapError: (error) =>
		error instanceof MissingRow ? new OperationError("not_found", "No such task.") : undefined,
});

const assigned = vi.fn();
const assignTasks = defineWorkspaceOperation({
	name: "tasks.assign",
	description: "Assign up to 100 tasks to a person or a team, all or none.",
	role: "member",
	effect: "write",
	input: z.object({
		workspace: z.string(),
		ids: z.array(z.string()).min(1).max(100),
		to: z.object({ kind: z.enum(["person", "team"]), id: z.string() }),
	}),
	output: z.object({ assigned: z.number().int(), at: timestamp() }),
	async run({ workspace, actor }, { ids, to }) {
		if (ids.includes("missing")) throw new MissingRow();
		assigned(workspace.id, actor.credentialId, ids, to.id);
		return { assigned: ids.length, at: new Date(0) };
	},
	dryRun: async (_context, { ids }) => ({ assigned: ids.length, at: new Date(0) }),
});

const as = (userId: string): Context => ({
	actor: { userId, via: "cli", credentialId: "device-1" } satisfies Actor,
});
const input = { workspace: "acme", ids: ["a", "b"], to: { kind: "team" as const, id: "team-1" } };
const failure = (promise: Promise<unknown>) =>
	promise.then(
		() => null,
		(error) => error,
	);

describe("running an operation", () => {
	it("gives the body what the scope resolved, and validates the result", async () => {
		expect(await assignTasks.run(as("ada"), input)).toEqual({
			assigned: 2,
			at: "1970-01-01T00:00:00.000Z",
		});
		expect(assigned).toHaveBeenCalledExactlyOnceWith("acme", "device-1", ["a", "b"], "team-1");
	});

	it("refuses, in order: no sign-in, bad input, no access, too low a role", async () => {
		assigned.mockClear();
		expect(await failure(assignTasks.run(null, input))).toMatchObject({
			code: "unauthenticated",
			status: 401,
		});
		expect(await failure(assignTasks.run(as("eve"), { ...input, ids: [] }))).toMatchObject({
			code: "invalid",
			issues: [{ path: "ids", message: expect.any(String) }],
		});
		expect(await failure(assignTasks.run(as("eve"), input))).toMatchObject({ code: "not_found" });
		expect(await failure(assignTasks.run(as("bob"), input))).toMatchObject({ code: "forbidden" });
		expect(assigned).not.toHaveBeenCalled();
	});

	it("never reaches `run` in a dry run", async () => {
		assigned.mockClear();
		expect(await assignTasks.run(as("ada"), input, { dryRun: true })).toMatchObject({
			assigned: 2,
		});
		expect(assigned).not.toHaveBeenCalled();
		// The checks still apply.
		expect(await failure(assignTasks.run(as("bob"), input, { dryRun: true }))).toMatchObject({
			code: "forbidden",
		});
	});

	it("refuses a dry run of a write that has none, instead of doing it", async () => {
		const run = vi.fn(async () => ({}));
		const remove = defineWorkspaceOperation({
			name: "tasks.remove",
			description: "Remove a task for good.",
			role: "member",
			effect: "destructive",
			input: z.object({ workspace: z.string() }),
			output: z.object({}),
			run,
		});
		expect(remove.supportsDryRun).toBe(false);
		expect(
			await failure(remove.run(as("ada"), { workspace: "acme" }, { dryRun: true })),
		).toMatchObject({ code: "invalid" });
		expect(run).not.toHaveBeenCalled();
	});

	it("maps the app's own errors and leaves bugs alone", async () => {
		const missing = assignTasks.run(as("ada"), { ...input, ids: ["missing"] });
		expect(await failure(missing)).toMatchObject({ code: "not_found", message: "No such task." });
		const broken = defineWorkspaceOperation({
			name: "tasks.broken",
			description: "Throws something unexpected.",
			role: "viewer",
			effect: "read",
			input: z.object({ workspace: z.string() }),
			output: z.object({}),
			run: async () => {
				throw new TypeError("bug");
			},
		});
		expect(await failure(broken.run(as("ada"), { workspace: "acme" }))).toBeInstanceOf(TypeError);
	});

	it("parses the input once, so a transform sees the original value", async () => {
		const due = defineWorkspaceOperation({
			name: "tasks.due",
			description: "Set the day a task is due.",
			role: "viewer",
			effect: "read",
			input: z.object({ workspace: z.string(), on: z.string().transform((v) => new Date(v)) }),
			output: z.object({ on: timestamp() }),
			run: async (_context, { on }) => ({ on }),
		});
		expect(await due.run(as("ada"), { workspace: "acme", on: "2026-01-02" })).toEqual({
			on: "2026-01-02T00:00:00.000Z",
		});
	});

	it("drops fields the output doesn't list, and refuses a wrong one without its value", async () => {
		const read = (row: Record<string, unknown>) =>
			defineWorkspaceOperation({
				name: "tasks.get",
				description: "Read one task from the workspace.",
				role: "viewer",
				effect: "read",
				input: z.object({ workspace: z.string() }),
				output: z.object({ name: z.string() }),
				run: async () => row as { name: string },
			}).run(as("ada"), { workspace: "acme" });
		expect(await read({ name: "Report", tokenHash: "secret" })).toEqual({ name: "Report" });
		const error = await failure(read({ name: { private: "value" } }));
		expect(error.message).toContain("name");
		expect(error.message).not.toContain("value");
	});
});

describe("types", () => {
	it("needs the scope's input, a known role and the declared output", () => {
		const base = {
			name: "tasks.x",
			description: "Only here for its types.",
			role: "viewer",
			effect: "read",
			output: z.object({}),
			run: async () => ({}),
		} as const;
		// @ts-expect-error the scope finds the workspace in the input, and this has none
		defineWorkspaceOperation({ ...base, input: z.object({ id: z.string() }) });
		const ok = z.object({ workspace: z.string() });
		// @ts-expect-error not a role
		defineWorkspaceOperation({ ...base, input: ok, role: "boss" });
		// @ts-expect-error the result lacks `n`
		defineWorkspaceOperation({ ...base, input: ok, output: z.object({ n: z.number() }) });
		expectTypeOf(assignTasks.run).returns.resolves.toEqualTypeOf<{
			assigned: number;
			at: string;
		}>();
	});
});

describe("the registry", () => {
	it("finds operations by name", () => {
		const registry = createRegistry<Context>([assignTasks]);
		expect(registry.get("tasks.assign")).toBe(assignTasks);
		expect(registry.get("tasks.nope")).toBeUndefined();
		expect(registryProblems(registry)).toEqual([]);
	});

	it("refuses malformed names and names that make the same tool", () => {
		const named = (name: string) => ({ ...assignTasks, name });
		expect(toolName("me.setName")).toBe("me_set_name");
		expect(() => createRegistry<Context>([named("Assign tasks")])).toThrow(/resource.verb/);
		expect(() => createRegistry<Context>([assignTasks, assignTasks])).toThrow(/tasks_assign/);
		expect(() => createRegistry<Context>([named("a.bC"), named("a.b.c")])).toThrow(/a_b_c/);
	});

	it("reports a schema that can't be published", () => {
		const bad = defineWorkspaceOperation({
			name: "tasks.bad",
			description: "Short.",
			role: "viewer",
			effect: "read",
			input: z.object({ workspace: z.string() }),
			output: z.object({ at: z.date() }),
			run: async () => ({ at: new Date() }),
		});
		expect(registryProblems(createRegistry<Context>([bad]))).toEqual([
			expect.stringContaining("tasks.bad: describe"),
			expect.stringContaining("tasks.bad: output: Date"),
		]);
	});
});
