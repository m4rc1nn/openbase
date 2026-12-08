ALTER TABLE "order_items" ADD COLUMN IF NOT EXISTS "unit_purchase_price_gross" numeric(12, 2);--> statement-breakpoint
ALTER TABLE "order_items" ADD COLUMN IF NOT EXISTS "unit_purchase_price_currency" text;--> statement-breakpoint
ALTER TABLE "product_variants" ADD COLUMN IF NOT EXISTS "purchase_price_gross" numeric(12, 2);--> statement-breakpoint
ALTER TABLE "product_listings" ADD COLUMN IF NOT EXISTS "max_published_stock" integer;
