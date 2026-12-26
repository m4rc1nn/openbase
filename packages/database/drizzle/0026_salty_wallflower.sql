ALTER TABLE "shipments" ALTER COLUMN "metadata" SET DEFAULT '{"source":"DIRECT_COURIER"}'::jsonb;--> statement-breakpoint
ALTER TABLE "deliveries" ALTER COLUMN "created_by_user_id" SET DATA TYPE uuid USING "created_by_user_id"::uuid;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "buyer_login" text;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "delivery_method" text;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "dispatch_deadline" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "product_variants" ADD COLUMN "sku_generated" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "product_variants" ADD COLUMN "external_sku" text;--> statement-breakpoint
CREATE INDEX "orders_account_dispatch_deadline_idx" ON "orders" USING btree ("account_id","dispatch_deadline");--> statement-breakpoint
CREATE UNIQUE INDEX "product_listings_account_id_uidx" ON "product_listings" USING btree ("account_id","id");--> statement-breakpoint
ALTER TABLE "bulk_edit_selections" ADD CONSTRAINT "bulk_edit_selections_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deliveries" ADD CONSTRAINT "deliveries_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "import_run_offers" ADD CONSTRAINT "import_run_offers_integration_fk" FOREIGN KEY ("account_id","integration_id") REFERENCES "public"."integrations"("account_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "import_run_offers" ADD CONSTRAINT "import_run_offers_variant_fk" FOREIGN KEY ("account_id","variant_id") REFERENCES "public"."product_variants"("account_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "import_run_offers" ADD CONSTRAINT "import_run_offers_listing_fk" FOREIGN KEY ("account_id","listing_id") REFERENCES "public"."product_listings"("account_id","id") ON DELETE cascade ON UPDATE no action;
