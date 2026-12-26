ALTER TABLE "shipments" ALTER COLUMN "metadata" SET DEFAULT '{"source":"DIRECT_COURIER"}'::jsonb;--> statement-breakpoint
ALTER TABLE "deliveries" ALTER COLUMN "created_by_user_id" SET DATA TYPE uuid USING CASE WHEN "created_by_user_id"::text ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' THEN "created_by_user_id"::uuid ELSE NULL END;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN IF NOT EXISTS "buyer_login" text;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN IF NOT EXISTS "delivery_method" text;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN IF NOT EXISTS "dispatch_deadline" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "product_variants" ADD COLUMN IF NOT EXISTS "sku_generated" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "product_variants" ADD COLUMN IF NOT EXISTS "external_sku" text;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "orders_account_dispatch_deadline_idx" ON "orders" USING btree ("account_id","dispatch_deadline");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "product_listings_account_id_uidx" ON "product_listings" USING btree ("account_id","id");--> statement-breakpoint
UPDATE "bulk_edit_selections" SET "created_by_user_id" = NULL WHERE "created_by_user_id" IS NOT NULL AND NOT EXISTS (SELECT 1 FROM "public"."users" u WHERE u."id" = "bulk_edit_selections"."created_by_user_id");--> statement-breakpoint
UPDATE "deliveries" SET "created_by_user_id" = NULL WHERE "created_by_user_id" IS NOT NULL AND NOT EXISTS (SELECT 1 FROM "public"."users" u WHERE u."id" = "deliveries"."created_by_user_id");--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'bulk_edit_selections_created_by_user_id_users_id_fk') THEN
    ALTER TABLE "bulk_edit_selections" ADD CONSTRAINT "bulk_edit_selections_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
  END IF;
END $$;--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'deliveries_created_by_user_id_users_id_fk') THEN
    ALTER TABLE "deliveries" ADD CONSTRAINT "deliveries_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
  END IF;
END $$;--> statement-breakpoint
DELETE FROM "import_run_offers" r WHERE NOT EXISTS (SELECT 1 FROM "public"."integrations" i WHERE i."account_id" = r."account_id" AND i."id" = r."integration_id");--> statement-breakpoint
DELETE FROM "import_run_offers" r WHERE r."variant_id" IS NOT NULL AND NOT EXISTS (SELECT 1 FROM "public"."product_variants" v WHERE v."account_id" = r."account_id" AND v."id" = r."variant_id");--> statement-breakpoint
DELETE FROM "import_run_offers" r WHERE r."listing_id" IS NOT NULL AND NOT EXISTS (SELECT 1 FROM "public"."product_listings" l WHERE l."account_id" = r."account_id" AND l."id" = r."listing_id");--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'import_run_offers_integration_fk') THEN
    ALTER TABLE "import_run_offers" ADD CONSTRAINT "import_run_offers_integration_fk" FOREIGN KEY ("account_id","integration_id") REFERENCES "public"."integrations"("account_id","id") ON DELETE cascade ON UPDATE no action;
  END IF;
END $$;--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'import_run_offers_variant_fk') THEN
    ALTER TABLE "import_run_offers" ADD CONSTRAINT "import_run_offers_variant_fk" FOREIGN KEY ("account_id","variant_id") REFERENCES "public"."product_variants"("account_id","id") ON DELETE cascade ON UPDATE no action;
  END IF;
END $$;--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'import_run_offers_listing_fk') THEN
    ALTER TABLE "import_run_offers" ADD CONSTRAINT "import_run_offers_listing_fk" FOREIGN KEY ("account_id","listing_id") REFERENCES "public"."product_listings"("account_id","id") ON DELETE cascade ON UPDATE no action;
  END IF;
END $$;
