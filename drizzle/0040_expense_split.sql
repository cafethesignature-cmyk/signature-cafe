ALTER TABLE "expenses" ADD COLUMN IF NOT EXISTS "cash_amount" numeric(12, 2) DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "expenses" ADD COLUMN IF NOT EXISTS "upi_amount" numeric(12, 2) DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "expenses" ADD COLUMN IF NOT EXISTS "card_amount" numeric(12, 2) DEFAULT 0 NOT NULL;
