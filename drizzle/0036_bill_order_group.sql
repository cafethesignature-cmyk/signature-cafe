-- Parts of one customer's order billed separately (Billing's tick boxes) share an order group, so the final bill can show the earlier parts.
ALTER TABLE "bills" ADD COLUMN IF NOT EXISTS "order_group" text DEFAULT '' NOT NULL;
