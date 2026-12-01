-- The parts of one held bill share one invoice number, so the invoice number can no longer be unique on its own.
DROP INDEX IF EXISTS "bills_invoice_uq";--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "bills_invoice_idx" ON "bills" USING btree ("invoice_no");
