CREATE TABLE "inventory_lots" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"account_id" uuid NOT NULL,
	"variant_id" uuid NOT NULL,
	"source_movement_id" uuid,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" date,
	"initial_quantity" integer NOT NULL,
	"remaining_quantity" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "inventory_lots_initial_quantity_positive_chk" CHECK ("inventory_lots"."initial_quantity" > 0),
	CONSTRAINT "inventory_lots_remaining_quantity_bounds_chk" CHECK ("inventory_lots"."remaining_quantity" >= 0 AND "inventory_lots"."remaining_quantity" <= "inventory_lots"."initial_quantity")
);
--> statement-breakpoint
ALTER TABLE "inventory_movements" ADD COLUMN "expires_at" date;--> statement-breakpoint
ALTER TABLE "inventory_lots" ADD CONSTRAINT "inventory_lots_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory_lots" ADD CONSTRAINT "inventory_lots_source_movement_id_inventory_movements_id_fk" FOREIGN KEY ("source_movement_id") REFERENCES "public"."inventory_movements"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory_lots" ADD CONSTRAINT "inventory_lots_variant_fk" FOREIGN KEY ("account_id","variant_id") REFERENCES "public"."product_variants"("account_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "inventory_lots_fifo_active_idx" ON "inventory_lots" USING btree ("account_id","variant_id","received_at","id") WHERE "inventory_lots"."remaining_quantity" > 0;--> statement-breakpoint
CREATE INDEX "inventory_lots_expiry_active_idx" ON "inventory_lots" USING btree ("account_id","variant_id","expires_at") WHERE "inventory_lots"."remaining_quantity" > 0 AND "inventory_lots"."expires_at" IS NOT NULL;--> statement-breakpoint
-- Deployment order: run this migration (including the backfill below) before
-- starting lot-aware application instances. The query is tenant-isolated and
-- idempotent: for any variant whose on_hand exceeds its existing lot total,
-- it inserts a single undated inherited lot (source_movement_id IS NULL) for
-- the exact missing remainder using inventory_levels.updated_at as an
-- approximate historical timestamp.
INSERT INTO "inventory_lots" (
	"id",
	"account_id",
	"variant_id",
	"source_movement_id",
	"received_at",
	"expires_at",
	"initial_quantity",
	"remaining_quantity",
	"created_at",
	"updated_at"
)
SELECT
	gen_random_uuid(),
	il."account_id",
	il."variant_id",
	NULL,
	il."updated_at",
	NULL,
	(il."on_hand" - COALESCE(existing."total_remaining", 0)),
	(il."on_hand" - COALESCE(existing."total_remaining", 0)),
	now(),
	now()
FROM "inventory_levels" il
LEFT JOIN (
	SELECT
		"account_id",
		"variant_id",
		SUM("remaining_quantity")::integer AS "total_remaining"
	FROM "inventory_lots"
	GROUP BY "account_id", "variant_id"
) existing
	ON existing."account_id" = il."account_id"
	AND existing."variant_id" = il."variant_id"
WHERE (il."on_hand" - COALESCE(existing."total_remaining", 0)) > 0;
