CREATE TABLE "warehouses" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"account_id" uuid NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"is_default" boolean DEFAULT false NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"address" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "product_variants" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"account_id" uuid NOT NULL,
	"product_id" uuid NOT NULL,
	"sku" text NOT NULL,
	"ean" text,
	"name" text NOT NULL,
	"price_gross" numeric(12, 2) DEFAULT '0.00' NOT NULL,
	"currency" text DEFAULT 'PLN' NOT NULL,
	"vat_rate" numeric(5, 2) DEFAULT '23.00' NOT NULL,
	"weight_grams" integer,
	"length_mm" integer,
	"width_mm" integer,
	"height_mm" integer,
	"attributes" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "products" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"account_id" uuid NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"category" text,
	"status" text DEFAULT 'ACTIVE' NOT NULL,
	"metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "inventory_levels" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"account_id" uuid NOT NULL,
	"warehouse_id" uuid NOT NULL,
	"variant_id" uuid NOT NULL,
	"on_hand" integer DEFAULT 0 NOT NULL,
	"reserved" integer DEFAULT 0 NOT NULL,
	"safety_stock" integer DEFAULT 0 NOT NULL,
	"stock_version" integer DEFAULT 0 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "inventory_levels_on_hand_non_negative_chk" CHECK ("inventory_levels"."on_hand" >= 0),
	CONSTRAINT "inventory_levels_reserved_non_negative_chk" CHECK ("inventory_levels"."reserved" >= 0),
	CONSTRAINT "inventory_levels_safety_stock_non_negative_chk" CHECK ("inventory_levels"."safety_stock" >= 0),
	CONSTRAINT "inventory_levels_stock_version_non_negative_chk" CHECK ("inventory_levels"."stock_version" >= 0)
);
--> statement-breakpoint
CREATE TABLE "inventory_movements" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"account_id" uuid NOT NULL,
	"warehouse_id" uuid NOT NULL,
	"variant_id" uuid NOT NULL,
	"type" text NOT NULL,
	"delta_on_hand" integer NOT NULL,
	"delta_reserved" integer NOT NULL,
	"resulting_on_hand" integer NOT NULL,
	"resulting_reserved" integer NOT NULL,
	"resulting_stock_version" integer NOT NULL,
	"resulting_aggregate_revision" integer NOT NULL,
	"reason" text,
	"reference_type" text NOT NULL,
	"reference_id" text,
	"idempotency_key" text,
	"request_hash" text,
	"actor_id" text NOT NULL,
	"actor_type" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "inventory_reservations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"account_id" uuid NOT NULL,
	"order_id" uuid NOT NULL,
	"order_item_id" uuid NOT NULL,
	"warehouse_id" uuid NOT NULL,
	"variant_id" uuid NOT NULL,
	"quantity" integer NOT NULL,
	"status" text DEFAULT 'ACTIVE' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "inventory_reservations_quantity_positive_chk" CHECK ("inventory_reservations"."quantity" > 0)
);
--> statement-breakpoint
CREATE TABLE "variant_inventory_revisions" (
	"account_id" uuid NOT NULL,
	"variant_id" uuid NOT NULL,
	"revision" integer DEFAULT 0 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "variant_inventory_revisions_pk" PRIMARY KEY("account_id","variant_id"),
	CONSTRAINT "variant_inventory_revisions_non_negative_chk" CHECK ("variant_inventory_revisions"."revision" >= 0)
);
--> statement-breakpoint
CREATE TABLE "product_listings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"account_id" uuid NOT NULL,
	"variant_id" uuid NOT NULL,
	"integration_id" uuid NOT NULL,
	"external_offer_id" text NOT NULL,
	"external_sku" text,
	"sync_stock_enabled" boolean DEFAULT true NOT NULL,
	"requested_version" integer DEFAULT 0 NOT NULL,
	"last_synced_version" integer DEFAULT -1 NOT NULL,
	"last_synced_stock" integer,
	"last_synced_at" timestamp with time zone,
	"last_sync_error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "warehouses_account_id_id_uidx" ON "warehouses" USING btree ("account_id","id");--> statement-breakpoint
CREATE UNIQUE INDEX "warehouses_account_code_uidx" ON "warehouses" USING btree ("account_id","code");--> statement-breakpoint
CREATE UNIQUE INDEX "warehouses_account_default_uidx" ON "warehouses" USING btree ("account_id") WHERE "warehouses"."is_default" = true AND "warehouses"."deleted_at" IS NULL;--> statement-breakpoint
CREATE INDEX "warehouses_account_active_idx" ON "warehouses" USING btree ("account_id","is_active");--> statement-breakpoint
CREATE UNIQUE INDEX "product_variants_account_id_id_uidx" ON "product_variants" USING btree ("account_id","id");--> statement-breakpoint
CREATE UNIQUE INDEX "product_variants_account_sku_uidx" ON "product_variants" USING btree ("account_id","sku") WHERE "product_variants"."deleted_at" IS NULL;--> statement-breakpoint
CREATE INDEX "product_variants_account_ean_idx" ON "product_variants" USING btree ("account_id","ean") WHERE "product_variants"."deleted_at" IS NULL;--> statement-breakpoint
CREATE INDEX "product_variants_product_idx" ON "product_variants" USING btree ("product_id");--> statement-breakpoint
CREATE UNIQUE INDEX "products_account_id_id_uidx" ON "products" USING btree ("account_id","id");--> statement-breakpoint
CREATE INDEX "products_account_created_id_idx" ON "products" USING btree ("account_id","created_at" DESC NULLS LAST,"id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "products_account_status_idx" ON "products" USING btree ("account_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "inventory_levels_warehouse_variant_uidx" ON "inventory_levels" USING btree ("warehouse_id","variant_id");--> statement-breakpoint
CREATE INDEX "inventory_levels_account_variant_idx" ON "inventory_levels" USING btree ("account_id","variant_id");--> statement-breakpoint
CREATE UNIQUE INDEX "inventory_movements_account_idempotency_uidx" ON "inventory_movements" USING btree ("account_id","idempotency_key") WHERE "inventory_movements"."idempotency_key" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "inventory_movements_account_variant_created_idx" ON "inventory_movements" USING btree ("account_id","variant_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "inventory_movements_account_warehouse_created_idx" ON "inventory_movements" USING btree ("account_id","warehouse_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE UNIQUE INDEX "inventory_reservations_active_item_wh_uidx" ON "inventory_reservations" USING btree ("account_id","order_item_id","warehouse_id") WHERE "inventory_reservations"."status" = 'ACTIVE';--> statement-breakpoint
CREATE INDEX "inventory_reservations_account_order_status_idx" ON "inventory_reservations" USING btree ("account_id","order_id","status");--> statement-breakpoint
CREATE INDEX "inventory_reservations_account_variant_status_idx" ON "inventory_reservations" USING btree ("account_id","variant_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "product_listings_integration_offer_uidx" ON "product_listings" USING btree ("integration_id","external_offer_id");--> statement-breakpoint
CREATE INDEX "product_listings_account_int_var_sync_idx" ON "product_listings" USING btree ("account_id","integration_id","variant_id","sync_stock_enabled");--> statement-breakpoint
CREATE UNIQUE INDEX "integrations_account_id_id_uidx" ON "integrations" USING btree ("account_id","id");--> statement-breakpoint
CREATE UNIQUE INDEX "orders_account_id_id_uidx" ON "orders" USING btree ("account_id","id");--> statement-breakpoint
CREATE UNIQUE INDEX "order_items_order_id_id_uidx" ON "order_items" USING btree ("order_id","id");--> statement-breakpoint
ALTER TABLE "warehouses" ADD CONSTRAINT "warehouses_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_variants" ADD CONSTRAINT "product_variants_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_variants" ADD CONSTRAINT "product_variants_account_product_fk" FOREIGN KEY ("account_id","product_id") REFERENCES "public"."products"("account_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "products" ADD CONSTRAINT "products_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory_levels" ADD CONSTRAINT "inventory_levels_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory_levels" ADD CONSTRAINT "inventory_levels_warehouse_fk" FOREIGN KEY ("account_id","warehouse_id") REFERENCES "public"."warehouses"("account_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory_levels" ADD CONSTRAINT "inventory_levels_variant_fk" FOREIGN KEY ("account_id","variant_id") REFERENCES "public"."product_variants"("account_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory_movements" ADD CONSTRAINT "inventory_movements_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory_movements" ADD CONSTRAINT "inventory_movements_warehouse_fk" FOREIGN KEY ("account_id","warehouse_id") REFERENCES "public"."warehouses"("account_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory_movements" ADD CONSTRAINT "inventory_movements_variant_fk" FOREIGN KEY ("account_id","variant_id") REFERENCES "public"."product_variants"("account_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory_reservations" ADD CONSTRAINT "inventory_reservations_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory_reservations" ADD CONSTRAINT "inventory_reservations_order_fk" FOREIGN KEY ("account_id","order_id") REFERENCES "public"."orders"("account_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory_reservations" ADD CONSTRAINT "inventory_reservations_order_item_fk" FOREIGN KEY ("order_id","order_item_id") REFERENCES "public"."order_items"("order_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory_reservations" ADD CONSTRAINT "inventory_reservations_warehouse_fk" FOREIGN KEY ("account_id","warehouse_id") REFERENCES "public"."warehouses"("account_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory_reservations" ADD CONSTRAINT "inventory_reservations_variant_fk" FOREIGN KEY ("account_id","variant_id") REFERENCES "public"."product_variants"("account_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "variant_inventory_revisions" ADD CONSTRAINT "variant_inventory_revisions_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "variant_inventory_revisions" ADD CONSTRAINT "variant_inventory_revisions_variant_fk" FOREIGN KEY ("account_id","variant_id") REFERENCES "public"."product_variants"("account_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_listings" ADD CONSTRAINT "product_listings_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_listings" ADD CONSTRAINT "product_listings_variant_fk" FOREIGN KEY ("account_id","variant_id") REFERENCES "public"."product_variants"("account_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_listings" ADD CONSTRAINT "product_listings_integration_fk" FOREIGN KEY ("account_id","integration_id") REFERENCES "public"."integrations"("account_id","id") ON DELETE restrict ON UPDATE no action;