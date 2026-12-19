ALTER TABLE "product_variants"
  ADD COLUMN IF NOT EXISTS "kind" text DEFAULT 'STANDARD' NOT NULL;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "product_variants"
    ADD CONSTRAINT "product_variants_kind_chk"
    CHECK ("kind" IN ('STANDARD', 'BUNDLE'));
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "product_bundle_components" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "account_id" uuid NOT NULL,
  "bundle_variant_id" uuid NOT NULL,
  "component_variant_id" uuid NOT NULL,
  "quantity" integer NOT NULL,
  "sort_order" integer DEFAULT 0 NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "product_bundle_components_quantity_pos_chk" CHECK ("quantity" > 0),
  CONSTRAINT "product_bundle_components_no_self_ref_chk" CHECK ("bundle_variant_id" <> "component_variant_id")
);
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "product_bundle_components"
    ADD CONSTRAINT "product_bundle_components_account_id_accounts_id_fk"
    FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "product_bundle_components"
    ADD CONSTRAINT "product_bundle_components_bundle_fk"
    FOREIGN KEY ("account_id", "bundle_variant_id") REFERENCES "public"."product_variants"("account_id", "id") ON DELETE restrict ON UPDATE no action;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "product_bundle_components"
    ADD CONSTRAINT "product_bundle_components_component_fk"
    FOREIGN KEY ("account_id", "component_variant_id") REFERENCES "public"."product_variants"("account_id", "id") ON DELETE restrict ON UPDATE no action;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "product_bundle_components_bundle_component_uidx"
  ON "product_bundle_components" USING btree ("account_id", "bundle_variant_id", "component_variant_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "product_bundle_components_component_idx"
  ON "product_bundle_components" USING btree ("account_id", "component_variant_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "product_bundle_components_bundle_idx"
  ON "product_bundle_components" USING btree ("account_id", "bundle_variant_id", "sort_order");
--> statement-breakpoint
DROP INDEX IF EXISTS "inventory_reservations_active_item_uidx";
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "inventory_reservations_active_item_uidx"
  ON "inventory_reservations" USING btree ("account_id", "order_item_id", "variant_id")
  WHERE ("status" = 'ACTIVE');
