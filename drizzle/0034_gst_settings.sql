-- One fixed GST rate for every GST bill (Settings → GST), and whether bills start as GST invoices.
ALTER TABLE "settings" ADD COLUMN IF NOT EXISTS "gst_rate" numeric(12, 2) DEFAULT 9 NOT NULL;--> statement-breakpoint
ALTER TABLE "settings" ADD COLUMN IF NOT EXISTS "gst_default" boolean DEFAULT false NOT NULL;
