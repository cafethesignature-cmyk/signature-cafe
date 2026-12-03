-- The Ingredient log is back: every purchase, batch use, waste and correction of an ingredient.
CREATE TABLE IF NOT EXISTS "ingredient_moves" (
	"id" text PRIMARY KEY NOT NULL,
	"ingredient_id" text NOT NULL,
	"ingredient_name" text NOT NULL,
	"unit" text NOT NULL,
	"qty" numeric(14, 3) NOT NULL,
	"type" text NOT NULL,
	"cost" numeric(12, 2) DEFAULT 0 NOT NULL,
	"balance_after" numeric(14, 3) NOT NULL,
	"batch_id" text,
	"note" text DEFAULT '' NOT NULL,
	"created_at" bigint NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ingredient_moves_created_idx" ON "ingredient_moves" USING btree ("created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ingredient_moves_ing_idx" ON "ingredient_moves" USING btree ("ingredient_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ingredient_moves_batch_idx" ON "ingredient_moves" USING btree ("batch_id");
