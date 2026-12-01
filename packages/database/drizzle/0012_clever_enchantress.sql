ALTER TABLE "warehouses" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
DROP TABLE "warehouses" CASCADE;--> statement-breakpoint
ALTER TABLE "inventory_levels" DROP CONSTRAINT IF EXISTS "inventory_levels_warehouse_fk";
--> statement-breakpoint
ALTER TABLE "inventory_movements" DROP CONSTRAINT IF EXISTS "inventory_movements_warehouse_fk";
--> statement-breakpoint
ALTER TABLE "inventory_reservations" DROP CONSTRAINT IF EXISTS "inventory_reservations_warehouse_fk";
--> statement-breakpoint
DROP INDEX "inventory_levels_warehouse_variant_uidx";--> statement-breakpoint
DROP INDEX "inventory_levels_account_variant_idx";--> statement-breakpoint
DROP INDEX "inventory_movements_account_warehouse_created_idx";--> statement-breakpoint
DROP INDEX "inventory_reservations_active_item_wh_uidx";--> statement-breakpoint
WITH aggregated_levels AS (
  SELECT
    account_id,
    variant_id,
    (array_agg(id ORDER BY updated_at ASC, id ASC))[1] AS keep_id,
    SUM(on_hand)::integer AS total_on_hand,
    SUM(reserved)::integer AS total_reserved,
    MAX(safety_stock)::integer AS max_safety_stock,
    MAX(stock_version)::integer AS max_stock_version
  FROM "inventory_levels"
  GROUP BY account_id, variant_id
  HAVING COUNT(*) > 1
)
UPDATE "inventory_levels" il
SET
  on_hand = al.total_on_hand,
  reserved = al.total_reserved,
  safety_stock = al.max_safety_stock,
  stock_version = al.max_stock_version
FROM aggregated_levels al
WHERE il.id = al.keep_id;--> statement-breakpoint
DELETE FROM "inventory_levels" il
USING (
  SELECT
    account_id,
    variant_id,
    (array_agg(id ORDER BY updated_at ASC, id ASC))[1] AS keep_id
  FROM "inventory_levels"
  GROUP BY account_id, variant_id
  HAVING COUNT(*) > 1
) dup
WHERE il.account_id = dup.account_id
  AND il.variant_id = dup.variant_id
  AND il.id <> dup.keep_id;--> statement-breakpoint
WITH aggregated_reservations AS (
  SELECT
    account_id,
    order_item_id,
    (array_agg(id ORDER BY created_at ASC, id ASC))[1] AS keep_id,
    SUM(quantity)::integer AS total_quantity
  FROM "inventory_reservations"
  WHERE status = 'ACTIVE'
  GROUP BY account_id, order_item_id
  HAVING COUNT(*) > 1
)
UPDATE "inventory_reservations" ir
SET quantity = ar.total_quantity
FROM aggregated_reservations ar
WHERE ir.id = ar.keep_id;--> statement-breakpoint
DELETE FROM "inventory_reservations" ir
USING (
  SELECT
    account_id,
    order_item_id,
    (array_agg(id ORDER BY created_at ASC, id ASC))[1] AS keep_id
  FROM "inventory_reservations"
  WHERE status = 'ACTIVE'
  GROUP BY account_id, order_item_id
  HAVING COUNT(*) > 1
) dup
WHERE ir.account_id = dup.account_id
  AND ir.order_item_id = dup.order_item_id
  AND ir.status = 'ACTIVE'
  AND ir.id <> dup.keep_id;--> statement-breakpoint
CREATE UNIQUE INDEX "inventory_levels_account_variant_uidx" ON "inventory_levels" USING btree ("account_id","variant_id");--> statement-breakpoint
CREATE UNIQUE INDEX "inventory_reservations_active_item_uidx" ON "inventory_reservations" USING btree ("account_id","order_item_id") WHERE "inventory_reservations"."status" = 'ACTIVE';--> statement-breakpoint
ALTER TABLE "inventory_levels" DROP COLUMN "warehouse_id";--> statement-breakpoint
ALTER TABLE "inventory_movements" DROP COLUMN "warehouse_id";--> statement-breakpoint
ALTER TABLE "inventory_reservations" DROP COLUMN "warehouse_id";