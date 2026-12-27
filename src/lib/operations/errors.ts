/**
 * The one way an operation says "no". Every caller (server action, API route, CLI, agent)
 * gets the same code, so each can react without reading the message.
 *
 * `message` is shown to people, so write it for them and never put another account's data in
 * it. Anything that is not an OperationError is a bug: callers log it and answer "something
 * went wrong".
 */
export const OPERATION_ERROR_STATUS = {
	unauthenticated: 401,
	two_factor_required: 403,
	forbidden: 403,
	not_found: 404,
	conflict: 409,
	invalid: 422,
	rate_limited: 429,
	/** The feature is turned off or not configured here. Trying again won't help. */
	unavailable: 503,
} as const;

export type OperationErrorCode = keyof typeof OPERATION_ERROR_STATUS;

export type OperationIssue = { path: string; message: string };

export class OperationError extends Error {
	override name = "OperationError";
	readonly code: OperationErrorCode;
	/** Which input fields were wrong, for `invalid`. */
	readonly issues?: OperationIssue[];
	/** What the caller can do next, when there is something. */
	readonly hint?: string;

	constructor(
		code: OperationErrorCode,
		message: string,
		details: { issues?: OperationIssue[]; hint?: string; cause?: unknown } = {},
	) {
		super(message, { cause: details.cause });
		this.code = code;
		this.issues = details.issues;
		this.hint = details.hint;
	}

	/** The HTTP status that goes with the code. */
	get status(): number {
		return OPERATION_ERROR_STATUS[this.code];
	}
}
