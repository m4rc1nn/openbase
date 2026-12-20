CREATE TABLE IF NOT EXISTS "deliveries" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "account_id" uuid NOT NULL,
  "number" text NOT NULL,
  "supplier_name" text,
  "external_document_number" text,
  "received_at" timestamp with time zone DEFAULT now() NOT NULL,
  "notes" text,
  "created_by_user_id" text,
  "idempotency_key" text,
  "request_hash" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "deleted_at" timestamp with time zone
);
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "deliveries"
    ADD CONSTRAINT "deliveries_account_id_accounts_id_fk"
    FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "deliveries_account_id_uidx"
  ON "deliveries" USING btree ("account_id", "id");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "deliveries_account_number_active_uidx"
  ON "deliveries" USING btree ("account_id", "number")
  WHERE ("deleted_at" IS NULL);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "deliveries_account_idempotency_uidx"
  ON "deliveries" USING btree ("account_id", "idempotency_key")
  WHERE ("idempotency_key" IS NOT NULL);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "deliveries_account_received_idx"
  ON "deliveries" USING btree ("account_id", "received_at" DESC NULLS LAST, "id" DESC NULLS LAST)
  WHERE ("deleted_at" IS NULL);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "deliveries_account_supplier_idx"
  ON "deliveries" USING btree ("account_id", "supplier_name")
  WHERE ("deleted_at" IS NULL AND "supplier_name" IS NOT NULL);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "delivery_items" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "account_id" uuid NOT NULL,
  "delivery_id" uuid NOT NULL,
  "variant_id" uuid NOT NULL,
  "lot_id" uuid,
  "quantity" integer NOT NULL,
  "expires_at" date,
  "unit_purchase_price_gross" numeric(12, 2),
  "currency" text DEFAULT 'PLN' NOT NULL,
  "sort_order" integer DEFAULT 0 NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "delivery_items_quantity_pos_chk" CHECK ("quantity" > 0)
);
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "delivery_items"
    ADD CONSTRAINT "delivery_items_account_id_accounts_id_fk"
    FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "delivery_items"
    ADD CONSTRAINT "delivery_items_delivery_fk"
    FOREIGN KEY ("account_id", "delivery_id") REFERENCES "public"."deliveries"("account_id", "id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "delivery_items"
    ADD CONSTRAINT "delivery_items_variant_fk"
    FOREIGN KEY ("account_id", "variant_id") REFERENCES "public"."product_variants"("account_id", "id") ON DELETE restrict ON UPDATE no action;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "delivery_items"
    ADD CONSTRAINT "delivery_items_lot_id_inventory_lots_id_fk"
    FOREIGN KEY ("lot_id") REFERENCES "public"."inventory_lots"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "delivery_items_delivery_sort_idx"
  ON "delivery_items" USING btree ("account_id", "delivery_id", "sort_order");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "delivery_items_account_variant_idx"
  ON "delivery_items" USING btree ("account_id", "variant_id");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "delivery_items_account_lot_uidx"
  ON "delivery_items" USING btree ("account_id", "lot_id")
  WHERE ("lot_id" IS NOT NULL);
