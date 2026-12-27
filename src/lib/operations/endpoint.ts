import { z } from "zod/v4";
import type { AnyOperation, OperationContext } from "./define";

export type HttpMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

/** Where an operation lives in the API. `{id}` in the path is the input field `id`. */
export type HttpBinding = { method: HttpMethod; path: `/${string}` };

type JsonSchema = Record<string, unknown>;

/** How each input field travels. Shared by the handler and the OpenAPI document. */
export type Endpoint = {
	method: HttpMethod;
	segments: { value: string; param: boolean }[];
	pathParams: string[];
	/** Fields in the query string: every other field of a GET or DELETE. */
	queryParams: string[];
	/** Whether the other fields are the JSON body. */
	hasBody: boolean;
	properties: Record<string, JsonSchema>;
	required: string[];
};

/**
 * Request header that asks for a dry run. The response repeats it once honoured, so a client
 * can tell when a server that doesn't know the header went ahead and made the change.
 */
export const DRY_RUN_HEADER = "Dry-Run";

/** Works out an operation's endpoint. Throws when the input can't travel that way. */
export function endpointOf<Context extends OperationContext>(
	operation: AnyOperation<Context>,
): Endpoint | null {
	const { name, http } = operation;
	if (!http) return null;
	const schema = z.toJSONSchema(operation.input, { io: "input" }) as {
		properties?: Record<string, JsonSchema>;
		required?: string[];
	};
	const properties = schema.properties ?? {};
	const segments = http.path
		.split("/")
		.slice(1)
		.map((part) => {
			const param = /^\{(\w+)\}$/.exec(part)?.[1];
			return param ? { value: param, param: true } : { value: part, param: false };
		});
	const pathParams = segments.filter((s) => s.param).map((s) => s.value);
	for (const param of pathParams) {
		if (!(param in properties)) throw new Error(`${name}: {${param}} is not in the input`);
	}
	const rest = Object.keys(properties).filter((key) => !pathParams.includes(key));
	const hasBody = http.method !== "GET" && http.method !== "DELETE";
	for (const key of [...pathParams, ...(hasBody ? [] : rest)]) {
		const types = typesOf(properties[key] ?? {});
		const item = properties[key]?.items as JsonSchema | undefined;
		const nested = types.has("object") || (item && [...typesOf(item)].some((t) => !SCALAR.has(t)));
		if (nested || (pathParams.includes(key) && types.has("array"))) {
			throw new Error(`${name}: "${key}" can't be sent in a URL; use a method with a body`);
		}
	}
	return {
		method: http.method,
		segments,
		pathParams,
		queryParams: hasBody ? [] : rest,
		hasBody,
		properties,
		required: schema.required ?? [],
	};
}

const SCALAR = new Set(["string", "number", "integer", "boolean", "null"]);

/** Every JSON type a schema accepts, through `anyOf` (which is how nullable is written). */
export function typesOf(schema: JsonSchema): Set<string> {
	const own = [schema.type].flat().filter((t): t is string => typeof t === "string");
	const nested = [schema.anyOf, schema.oneOf, schema.allOf]
		.flat()
		.filter((s): s is JsonSchema => typeof s === "object" && s !== null);
	return new Set([...own, ...nested.flatMap((s) => [...typesOf(s)])]);
}

/**
 * A URL value as the type its field expects. Text that doesn't fit is left as text, so the
 * operation's own validation explains what is wrong.
 */
export function fromUrl(values: string[], schema: JsonSchema): unknown {
	const types = typesOf(schema);
	if (types.has("array")) {
		const item = (schema.items as JsonSchema | undefined) ?? {};
		return values.map((value) => fromUrl([value], item));
	}
	if (values.length !== 1) return values;
	const [value = ""] = values;
	if (types.has("string")) return value;
	if ((types.has("number") || types.has("integer")) && value.trim() !== "") {
		const number = Number(value);
		if (Number.isFinite(number)) return number;
	}
	if (types.has("boolean") && (value === "true" || value === "false")) return value === "true";
	return value;
}
