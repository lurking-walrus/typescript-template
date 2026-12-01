CREATE TABLE "cli_auth_code" (
	"code_hash" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"code_challenge" text NOT NULL,
	"redirect_uri" text NOT NULL,
	"device_name" text NOT NULL,
	"expires_at" timestamp NOT NULL,
	"used_at" timestamp,
	"created_at" timestamp NOT NULL
);
--> statement-breakpoint
CREATE TABLE "cli_session" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"device_name" text NOT NULL,
	"access_token_hash" text NOT NULL,
	"access_expires_at" timestamp NOT NULL,
	"refresh_token_hash" text NOT NULL,
	"refresh_expires_at" timestamp NOT NULL,
	"last_used_at" timestamp,
	"revoked_at" timestamp,
	"created_at" timestamp NOT NULL,
	CONSTRAINT "cli_session_access_token_hash_unique" UNIQUE("access_token_hash"),
	CONSTRAINT "cli_session_refresh_token_hash_unique" UNIQUE("refresh_token_hash")
);
--> statement-breakpoint
ALTER TABLE "cli_auth_code" ADD CONSTRAINT "cli_auth_code_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cli_session" ADD CONSTRAINT "cli_session_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "cli_auth_code_user_id_idx" ON "cli_auth_code" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "cli_session_user_id_idx" ON "cli_session" USING btree ("user_id");