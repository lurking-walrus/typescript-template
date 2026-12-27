CREATE TABLE "stripe_event" (
	"id" text PRIMARY KEY NOT NULL,
	"type" text NOT NULL,
	"claim_token" text,
	"claimed_at" timestamp with time zone,
	"processed_at" timestamp with time zone,
	"attempts" integer DEFAULT 1 NOT NULL,
	"context" jsonb,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "subscription" ADD COLUMN "quantity" integer;--> statement-breakpoint
ALTER TABLE "subscription" ADD COLUMN "status_before" text;--> statement-breakpoint
ALTER TABLE "subscription" ADD COLUMN "price_id_before" text;--> statement-breakpoint
ALTER TABLE "subscription" ADD COLUMN "synced_at_us" bigint DEFAULT 0 NOT NULL;