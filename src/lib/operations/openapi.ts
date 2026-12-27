import { z } from "zod/v4";
import type { OperationContext } from "./define";
import { DRY_RUN_HEADER, endpointOf } from "./endpoint";
import { OPERATION_ERROR_STATUS } from "./errors";
import type { OperationRegistry } from "./registry";

type Json = Record<string, unknown>;

/**
 * The OpenAPI 3.1 document for every operation with an address. 3.1 uses JSON Schema as Zod
 * writes it, so nothing is translated. What OpenAPI has no word for goes in `x-effect`,
 * `x-scope`, `x-role` and `x-dry-run`, for generated clients.
 */
export function buildOpenApi<Context extends OperationContext>(
	registry: OperationRegistry<Context>,
	info: { title: string; version: string; basePath: string; description?: string },
): Json {
	const paths: Record<string, Json> = {};
	const byName = [...registry.operations].sort((a, b) => (a.name < b.name ? -1 : 1));
	for (const operation of byName) {
		const endpoint = endpointOf(operation);
		if (!endpoint || !operation.http) continue;
		const { properties, required } = endpoint;
		const parameter = (key: string, where: "path" | "query"): Json => {
			const { description, ...schema } = properties[key] ?? {};
			return {
				name: key,
				in: where,
				...(description ? { description } : {}),
				...(where === "path" || required.includes(key) ? { required: true } : {}),
				schema,
			};
		};
		const writes = operation.effect !== "read";
		const parameters = [
			...endpoint.pathParams.map((key) => parameter(key, "path")),
			...endpoint.queryParams.map((key) => parameter(key, "query")),
			...(writes && operation.supportsDryRun
				? [
						{
							name: DRY_RUN_HEADER,
							in: "header",
							description:
								"Check everything and answer what would happen, without doing it. The response repeats the header.",
							schema: { type: "boolean", default: false },
						},
					]
				: []),
		];
		const bodyKeys = endpoint.hasBody
			? Object.keys(properties).filter((key) => !endpoint.pathParams.includes(key))
			: [];
		const bodyRequired = bodyKeys.filter((key) => required.includes(key));
		const entry: Json = {
			operationId: operation.name,
			description: operation.description,
			"x-effect": operation.effect,
			"x-scope": operation.scope,
			"x-role": operation.role,
			"x-dry-run": writes && operation.supportsDryRun,
			...(parameters.length > 0 ? { parameters } : {}),
			...(bodyKeys.length > 0
				? {
						requestBody: {
							required: bodyRequired.length > 0,
							content: {
								"application/json": {
									schema: {
										type: "object",
										properties: Object.fromEntries(bodyKeys.map((key) => [key, properties[key]])),
										...(bodyRequired.length > 0 ? { required: bodyRequired } : {}),
									},
								},
							},
						},
					}
				: {}),
			responses: {
				"200": {
					description: "Done.",
					content: { "application/json": { schema: outputSchema(operation.output) } },
				},
				default: { $ref: "#/components/responses/Error" },
			},
		};
		const { path, method } = operation.http;
		paths[path] = { ...paths[path], [method.toLowerCase()]: entry };
	}
	return {
		openapi: "3.1.0",
		info: {
			title: info.title,
			version: info.version,
			...(info.description ? { description: info.description } : {}),
		},
		servers: [{ url: info.basePath }],
		security: [{ bearer: [] }],
		paths: Object.fromEntries(Object.entries(paths).sort(([a], [b]) => (a < b ? -1 : 1))),
		components: {
			securitySchemes: { bearer: { type: "http", scheme: "bearer" } },
			responses: {
				Error: {
					description:
						"The request was refused or failed. `code` is stable; `error` is for people and may be reworded.",
					content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } },
				},
			},
			schemas: { Error: errorSchema },
		},
	};
}

/**
 * Zod marks a stripped object as closed. A client that believed it would break when a field is
 * added, which this API may do at any time, so the mark is removed.
 */
function outputSchema(schema: z.ZodObject): Json {
	const { $schema: _, ...rest } = z.toJSONSchema(schema, {
		io: "output",
		override: ({ jsonSchema }) => {
			if (jsonSchema.additionalProperties === false) delete jsonSchema.additionalProperties;
		},
	});
	return rest;
}

const errorSchema: Json = {
	type: "object",
	required: ["code", "error"],
	properties: {
		code: {
			type: "string",
			description: `One of ${[
				...Object.keys(OPERATION_ERROR_STATUS),
				"bad_request",
				"method_not_allowed",
				"internal",
			].join(", ")}. More may be added.`,
		},
		error: { type: "string", description: "What went wrong, for a person." },
		issues: {
			type: "array",
			description: "Which input fields were wrong.",
			items: {
				type: "object",
				required: ["path", "message"],
				properties: { path: { type: "string" }, message: { type: "string" } },
			},
		},
		hint: { type: "string", description: "What to do next." },
	},
};
