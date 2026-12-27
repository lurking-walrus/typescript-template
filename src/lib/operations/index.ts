/**
 * Define an action once and call it from every interface (ADR-0032). This folder is generic:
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
export {
	OPERATION_ERROR_STATUS,
	OperationError,
	type OperationErrorCode,
	type OperationIssue,
} from "./errors";
export { createRegistry, type OperationRegistry, toolName } from "./registry";
