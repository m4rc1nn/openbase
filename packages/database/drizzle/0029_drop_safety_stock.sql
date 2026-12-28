ALTER TABLE "inventory_levels" DROP CONSTRAINT IF EXISTS "inventory_levels_safety_stock_non_negative_chk";--> statement-breakpoint
ALTER TABLE "inventory_levels" DROP COLUMN IF EXISTS "safety_stock";
