/**
 * Define an action once and call it from every interface (ADR-0033). This folder is generic:
 * it imports only `zod` and itself, never the app or Next.js, so it can become a package.
 * `src/__tests__/operations-boundary.test.ts` enforces that. The app's side is in
 * `src/operations/`.
 */
export {
	type Actor,
	type AnyOperation,
	type AuthorizeRequest,
	defineScope,
	type Effect,
	type Operation,
	type OperationContext,
	type OperationDefinition,
	type RunOptions,
	type ScopeDefinition,
	timestamp,
	type Via,
} from "./define";
export type { HttpBinding, HttpMethod } from "./endpoint";
export {
	OPERATION_ERROR_STATUS,
	OperationError,
	type OperationErrorCode,
	type OperationIssue,
} from "./errors";
export { type ApiErrorBody, createHttpHandler, type HttpHandlerOptions } from "./http";
export { buildOpenApi } from "./openapi";
export { decodeCursor, page, pageInput, toPage } from "./pagination";
export { createRegistry, type OperationRegistry, toolName } from "./registry";
