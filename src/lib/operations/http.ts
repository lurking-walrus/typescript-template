import type { AnyOperation, OperationContext } from "./define";
import { DRY_RUN_HEADER, type Endpoint, endpointOf, fromUrl } from "./endpoint";
import { OperationError, type OperationIssue } from "./errors";
import type { OperationRegistry } from "./registry";

/**
 * Every failure of the API has this body. `code` is for programs, `error` for people. Add
 * fields if needed, but never change or remove one: installed clients read them.
 */
export type ApiErrorBody = {
	code: string;
	error: string;
	issues?: OperationIssue[];
	hint?: string;
};

export type HttpHandlerOptions<Context extends OperationContext> = {
	registry: OperationRegistry<Context>;
	/** e.g. `/api/v1` */
	basePath: string;
	/** The caller, or null when not signed in. May throw an OperationError to refuse. */
	authenticate(request: Request): Promise<Context | null>;
	/** What to tell a caller who isn't signed in. */
	signInMessage?: string;
	/** Reports an unexpected error. The caller only sees "something went wrong". */
	onError?(error: unknown, operation: string): void;
};

/** Personal data: no shared or browser cache may keep it. */
const HEADERS = { "Cache-Control": "private, no-store" };

function respond(status: number, body: unknown, headers: Record<string, string> = {}): Response {
	return Response.json(body, { status, headers: { ...HEADERS, ...headers } });
}

function failure(
	status: number,
	body: ApiErrorBody,
	headers: Record<string, string> = {},
): Response {
	return respond(status, body, headers);
}

/**
 * One handler for the whole API: finds the operation for the method and path, builds its input
 * from the path, the query or the JSON body, runs it, and turns the outcome into a response.
 * Takes and returns the platform's own Request and Response, so any framework can mount it.
 */
export function createHttpHandler<Context extends OperationContext>(
	options: HttpHandlerOptions<Context>,
): (request: Request) => Promise<Response> {
	const routes = compile(options.registry);

	return async (request) => {
		const url = new URL(request.url);
		const match = findRoute(routes, request.method, url.pathname.slice(options.basePath.length));
		if (!match.route) {
			return match.allowed.length > 0
				? failure(
						405,
						{ code: "method_not_allowed", error: `${request.method} isn't supported here.` },
						{ Allow: match.allowed.join(", ") },
					)
				: failure(404, { code: "not_found", error: "There is nothing at this address." });
		}
		const { operation, endpoint } = match.route;
		try {
			const context = await options.authenticate(request);
			// Before the body is read, so a caller who isn't signed in can't make us parse one.
			if (!context) {
				throw new OperationError("unauthenticated", options.signInMessage ?? "Not signed in.");
			}
			const input = await readInput(request, url, endpoint, match.path);
			const dryRun = readDryRun(request);
			const output = await operation.run(context, input, { dryRun });
			return respond(200, output, dryRun ? { [DRY_RUN_HEADER]: "true" } : {});
		} catch (error) {
			if (error instanceof BadBody) {
				return failure(400, { code: "bad_request", error: error.message });
			}
			if (error instanceof OperationError) {
				return failure(
					error.status,
					{ code: error.code, error: error.message, issues: error.issues, hint: error.hint },
					error.code === "unauthenticated"
						? { "WWW-Authenticate": 'Bearer error="invalid_token"' }
						: {},
				);
			}
			options.onError?.(error, operation.name);
			return failure(500, { code: "internal", error: "Something went wrong." });
		}
	};
}

type Route<Context extends OperationContext> = {
	operation: AnyOperation<Context>;
	endpoint: Endpoint;
};

function compile<Context extends OperationContext>(
	registry: OperationRegistry<Context>,
): Route<Context>[] {
	const taken = new Map<string, string>();
	const routes: Route<Context>[] = [];
	for (const operation of registry.operations) {
		const endpoint = endpointOf(operation);
		if (!endpoint) continue;
		const shape = endpoint.segments.map((s) => (s.param ? "{}" : s.value)).join("/");
		const key = `${endpoint.method} /${shape}`;
		const other = taken.get(key);
		if (other) throw new Error(`${other} and ${operation.name} are both ${key}`);
		taken.set(key, operation.name);
		routes.push({ operation, endpoint });
	}
	// `/tasks/archived` wins over `/tasks/{id}`.
	return routes.sort((a, b) => a.endpoint.pathParams.length - b.endpoint.pathParams.length);
}

function findRoute<Context extends OperationContext>(
	routes: Route<Context>[],
	method: string,
	pathname: string,
) {
	const parts = pathname.replace(/^\//, "").split("/");
	const allowed = new Set<string>();
	for (const route of routes) {
		const path = matchPath(route.endpoint, parts);
		if (!path) continue;
		if (route.endpoint.method === method) return { route, path, allowed: [] };
		allowed.add(route.endpoint.method);
	}
	return { route: null, path: {}, allowed: [...allowed] };
}

function matchPath({ segments }: Endpoint, parts: string[]): Record<string, string> | null {
	if (parts.length !== segments.length) return null;
	const params: Record<string, string> = {};
	for (const [i, segment] of segments.entries()) {
		const part = parts[i] ?? "";
		if (!segment.param) {
			if (segment.value !== part) return null;
			continue;
		}
		if (part === "") return null;
		try {
			params[segment.value] = decodeURIComponent(part);
		} catch {
			return null;
		}
	}
	return params;
}

class BadBody extends Error {}

async function readInput(
	request: Request,
	url: URL,
	endpoint: Endpoint,
	path: Record<string, string>,
): Promise<Record<string, unknown>> {
	const input: Record<string, unknown> = endpoint.hasBody ? await readBody(request) : {};
	for (const key of endpoint.queryParams) {
		const values = url.searchParams.getAll(key);
		if (values.length > 0) input[key] = fromUrl(values, endpoint.properties[key] ?? {});
	}
	// Last, so a body can't name a different record than the address does.
	for (const [key, value] of Object.entries(path)) {
		input[key] = fromUrl([value], endpoint.properties[key] ?? {});
	}
	return input;
}

async function readBody(request: Request): Promise<Record<string, unknown>> {
	const text = await request.text();
	// An operation without required input can be called with no body at all.
	if (text.trim() === "") return {};
	let body: unknown;
	try {
		body = JSON.parse(text);
	} catch {
		throw new BadBody("Body must be JSON.");
	}
	if (typeof body !== "object" || body === null || Array.isArray(body)) {
		throw new OperationError("invalid", "Body must be a JSON object.");
	}
	return { ...body };
}

/** Strict, because reading a misspelled "yes" as "no" would do the thing for real. */
function readDryRun(request: Request): boolean {
	const value = request.headers.get(DRY_RUN_HEADER);
	if (value === null || value === "false") return false;
	if (value === "true") return true;
	throw new OperationError("invalid", "Validation failed.", {
		issues: [{ path: DRY_RUN_HEADER, message: 'Use "true" or "false".' }],
	});
}
