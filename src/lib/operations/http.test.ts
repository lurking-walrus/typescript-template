import { describe, expect, it, vi } from "vitest";
import { z } from "zod/v4";
import {
	buildOpenApi,
	createHttpHandler,
	createRegistry,
	defineScope,
	type HttpBinding,
	type OperationContext,
	page,
	pageInput,
} from ".";
import { registryProblems, requestFor } from "./testing";

const defineOperation = defineScope({
	name: "account",
	roles: ["user"],
	authorize: (context: OperationContext) => context,
});

/** An operation that answers with the input it was given. */
function echo<Input extends z.ZodObject>(name: string, http: HttpBinding, input: Input) {
	return defineOperation({
		name,
		description: "Answers with the input it was given.",
		role: "user",
		effect: "write",
		http,
		input,
		output: z.object({ got: z.unknown() }),
		run: async (_context, got) => ({ got }),
	});
}

const list = echo(
	"tasks.search",
	{ method: "GET", path: "/teams/{team}/tasks" },
	z.object({
		team: z.string(),
		count: z.number().int().optional(),
		done: z.boolean().nullish(),
		tag: z.array(z.string()).optional(),
		text: z.string().optional(),
	}),
);
const update = echo(
	"tasks.update",
	{ method: "PATCH", path: "/teams/{team}/tasks/{id}" },
	z.object({ team: z.string(), id: z.string(), name: z.string().optional() }),
);
const archived = echo(
	"tasks.touchArchived",
	{ method: "PATCH", path: "/teams/{team}/tasks/archived" },
	z.object({ team: z.string() }),
);

const onError = vi.fn();
const registry = createRegistry<OperationContext>([list, update, archived]);
const handler = createHttpHandler({
	registry,
	basePath: "/api",
	onError,
	authenticate: async (request) =>
		request.headers.has("authorization")
			? { actor: { userId: "ada", via: "token", credentialId: "t" } }
			: null,
});

async function call(method: string, path: string, body?: unknown, signedIn = true) {
	const response = await handler(
		new Request(`http://localhost/api${path}`, {
			method,
			headers: signedIn ? { authorization: "Bearer x" } : {},
			body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
		}),
	);
	return {
		status: response.status,
		allow: response.headers.get("allow"),
		body: await response.json(),
	};
}

describe("the HTTP handler", () => {
	it("gives URL values the type their field expects", async () => {
		const { body } = await call(
			"GET",
			"/teams/a%2Fb/tasks?count=3&done=true&tag=x&tag=y&text=007&extra=1",
		);
		expect(body.got).toEqual({ team: "a/b", count: 3, done: true, tag: ["x", "y"], text: "007" });
		expect((await call("GET", "/teams/a/tasks?tag=x")).body.got).toEqual({ team: "a", tag: ["x"] });
	});

	it("explains a URL value of the wrong type instead of guessing", async () => {
		for (const query of ["count=many", "count=", "done=1", "text=a&text=b"]) {
			const { status, body } = await call("GET", `/teams/a/tasks?${query}`);
			expect(status, query).toBe(422);
			expect(body.issues[0].path).toBe(query.split("=")[0]);
		}
	});

	it("takes the record from the address, whatever the body says", async () => {
		const { body } = await call("PATCH", "/teams/a/tasks/1", { id: "2", team: "b", name: "n" });
		expect(body.got).toEqual({ team: "a", id: "1", name: "n" });
	});

	it("prefers a fixed address over one with a parameter", async () => {
		expect((await call("PATCH", "/teams/a/tasks/archived")).body.got).toEqual({ team: "a" });
	});

	it("refuses bodies that aren't JSON objects", async () => {
		expect((await call("PATCH", "/teams/a/tasks/1", "{")).body.code).toBe("bad_request");
		expect((await call("PATCH", "/teams/a/tasks/1", [1])).status).toBe(422);
	});

	it("answers JSON for a wrong address or method, and for no sign-in", async () => {
		expect(await call("GET", "/nope")).toMatchObject({ status: 404, body: { code: "not_found" } });
		expect(await call("GET", "/teams//tasks")).toMatchObject({ status: 404 });
		expect(await call("GET", "/teams/%E0%A4%A/tasks")).toMatchObject({ status: 404 });
		expect(await call("DELETE", "/teams/a/tasks")).toMatchObject({ status: 405, allow: "GET" });
		expect(await call("GET", "/teams/a/tasks", undefined, false)).toMatchObject({
			status: 401,
			body: { code: "unauthenticated" },
		});
	});

	it("reports a bug and hides it from the caller", async () => {
		const broken = defineOperation({
			name: "tasks.break",
			description: "Throws something unexpected.",
			role: "user",
			effect: "read",
			http: { method: "GET", path: "/break" },
			input: z.object({}),
			output: z.object({}),
			run: async () => {
				throw new Error("database password");
			},
		});
		const response = await createHttpHandler({
			registry: createRegistry<OperationContext>([broken]),
			basePath: "",
			onError,
			authenticate: async () => ({ actor: { userId: "a", via: "cli", credentialId: "c" } }),
		})(new Request("http://localhost/break"));
		expect(response.status).toBe(500);
		expect(await response.json()).toEqual({ code: "internal", error: "Something went wrong." });
		expect(onError).toHaveBeenCalledExactlyOnceWith(expect.any(Error), "tasks.break");
	});

	it("refuses two operations at one address", () => {
		const twin = echo(
			"tasks.twin",
			{ method: "GET", path: "/teams/{t}/tasks" },
			z.object({ t: z.string() }),
		);
		expect(() =>
			createHttpHandler({
				registry: createRegistry<OperationContext>([list, twin]),
				basePath: "",
				authenticate: async () => null,
			}),
		).toThrow(/tasks.search and tasks.twin/);
	});
});

describe("what can be published", () => {
	it("names every problem with an address or a list", () => {
		const nested = z.object({ filter: z.object({ a: z.string() }) });
		const unpaged = defineOperation({
			name: "tasks.list",
			description: "Lists without pages, which isn't allowed.",
			role: "user",
			effect: "read",
			input: z.object({}),
			output: z.object({ items: z.array(z.string()) }),
			run: async () => ({ items: [] }),
		});
		const problems = registryProblems(
			createRegistry<OperationContext>([
				echo("bad.param", { method: "GET", path: "/x/{id}" }, z.object({})),
				echo("bad.nested", { method: "GET", path: "/y" }, nested),
				echo("bad.reserved", { method: "POST", path: "/z" }, z.object({ dryRun: z.boolean() })),
				unpaged,
			]),
		);
		expect(problems).toEqual([
			"bad.param: {id} is not in the input",
			'bad.nested: "filter" can\'t be sent in a URL; use a method with a body',
			'bad.reserved: "dryRun" is reserved',
			"tasks.list: a list needs pageInput and page()",
		]);
	});

	it("builds the request a client sends", async () => {
		const input = { team: "a b", count: 2, tag: ["x", "y"] };
		const request = requestFor(list, input, {
			baseUrl: "http://localhost/api",
			headers: { authorization: "Bearer x" },
		});
		expect(request && (await (await handler(request)).json()).got).toEqual(input);
	});
});

describe("the OpenAPI document", () => {
	it("splits the input between path, query and body, and leaves outputs open", () => {
		const paged = defineOperation({
			name: "tasks.list",
			description: "List the tasks of a team.",
			role: "user",
			effect: "read",
			http: { method: "GET", path: "/teams/{team}/list" },
			input: z.object({ ...pageInput, team: z.string() }),
			output: page(z.object({ id: z.string() })),
			run: async () => ({ items: [], nextCursor: null }),
		});
		const document = buildOpenApi(createRegistry<OperationContext>([update, paged]), {
			title: "T",
			version: "1",
			basePath: "/api",
		}) as { paths: Record<string, Record<string, Record<string, unknown>>> };
		const get = document.paths["/teams/{team}/list"]?.get;
		expect(get).toMatchObject({
			operationId: "tasks.list",
			"x-effect": "read",
			"x-dry-run": false,
		});
		expect(
			((get?.parameters ?? []) as { name: string; in: string }[]).map((p) => [p.name, p.in]),
		).toEqual([
			["team", "path"],
			["limit", "query"],
			["cursor", "query"],
		]);
		expect(document.paths["/teams/{team}/tasks/{id}"]?.patch?.requestBody).toEqual({
			required: false,
			content: {
				"application/json": {
					schema: { type: "object", properties: { name: { type: "string" } } },
				},
			},
		});
		expect(JSON.stringify(document)).not.toContain("additionalProperties");
	});
});
