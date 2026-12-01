-- Hold in Billing: parked bills, and on each saved bill how often it was held and its part number.
CREATE TABLE IF NOT EXISTS "held_bills" (
	"id" text PRIMARY KEY NOT NULL,
	"customer_name" text DEFAULT '' NOT NULL,
	"customer_phone" text DEFAULT '' NOT NULL,
	"total" numeric(12, 2) DEFAULT 0 NOT NULL,
	"item_count" integer DEFAULT 0 NOT NULL,
	"holds" integer DEFAULT 1 NOT NULL,
	"draft" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL
);--> statement-breakpoint
ALTER TABLE "bills" ADD COLUMN IF NOT EXISTS "holds" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "bills" ADD COLUMN IF NOT EXISTS "part" integer DEFAULT 0 NOT NULL;
