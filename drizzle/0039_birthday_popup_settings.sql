-- Settings → Birthday popup: whether Billing shows it, when, and whose birthdays it lists.
ALTER TABLE "settings" ADD COLUMN IF NOT EXISTS "bday_popup" boolean DEFAULT true NOT NULL;
--> statement-breakpoint
ALTER TABLE "settings" ADD COLUMN IF NOT EXISTS "bday_popup_when" text DEFAULT 'login' NOT NULL;
--> statement-breakpoint
ALTER TABLE "settings" ADD COLUMN IF NOT EXISTS "bday_popup_range" text DEFAULT 'month' NOT NULL;
