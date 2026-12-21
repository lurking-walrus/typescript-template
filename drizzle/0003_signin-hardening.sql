CREATE TABLE "rate_limit" (
	"id" text PRIMARY KEY NOT NULL,
	"key" text NOT NULL,
	"count" integer NOT NULL,
	"last_request" bigint NOT NULL,
	CONSTRAINT "rate_limit_key_unique" UNIQUE("key")
);
--> statement-breakpoint
CREATE TABLE "signup_invite" (
	"id" text PRIMARY KEY NOT NULL,
	"code_hash" text NOT NULL,
	"email" text,
	"note" text,
	"expires_at" timestamp NOT NULL,
	"used_at" timestamp,
	"used_email" text,
	"revoked_at" timestamp,
	"created_at" timestamp NOT NULL,
	CONSTRAINT "signup_invite_code_hash_unique" UNIQUE("code_hash")
);
