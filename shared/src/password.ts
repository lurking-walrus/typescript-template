/**
 * The password policy, from `@kornorg/auth`, so the web and mobile forms check exactly what
 * the server enforces (ADR-0036).
 */
export {
	MAX_PASSWORD_LENGTH,
	MIN_PASSWORD_LENGTH,
	passwordError,
	passwordScore,
	REQUIRE_COMPOSITION,
	STRENGTH_LABELS,
} from "@kornorg/auth/client";
