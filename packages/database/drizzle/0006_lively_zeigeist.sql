CREATE TABLE "import_run_offers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"account_id" uuid NOT NULL,
	"import_run_id" uuid NOT NULL,
	"integration_id" uuid NOT NULL,
	"external_offer_id" text NOT NULL,
	"external_sku" text,
	"variant_id" uuid NOT NULL,
	"listing_id" uuid NOT NULL,
	"stock_available" integer NOT NULL,
	"was_new_variant" boolean DEFAULT false NOT NULL,
	"was_new_listing" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "import_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"account_id" uuid NOT NULL,
	"integration_id" uuid NOT NULL,
	"import_initial_stock" boolean DEFAULT true NOT NULL,
	"sku_mapping_policy" text DEFAULT 'GENERATE_INTERNAL' NOT NULL,
	"status" text DEFAULT 'PENDING' NOT NULL,
	"idempotency_key" text,
	"request_hash" text,
	"total_offers" integer DEFAULT 0 NOT NULL,
	"processed_offers" integer DEFAULT 0 NOT NULL,
	"created_products" integer DEFAULT 0 NOT NULL,
	"created_variants" integer DEFAULT 0 NOT NULL,
	"linked_listings" integer DEFAULT 0 NOT NULL,
	"skipped_offers" integer DEFAULT 0 NOT NULL,
	"failed_offers" integer DEFAULT 0 NOT NULL,
	"conflict_count" integer DEFAULT 0 NOT NULL,
	"last_processed_offset" integer DEFAULT 0 NOT NULL,
	"conflicts" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"error_summary" text,
	"started_at" timestamp with time zone,
	"completed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "product_variants" ALTER COLUMN "vat_rate" DROP DEFAULT;--> statement-breakpoint
ALTER TABLE "product_variants" ALTER COLUMN "vat_rate" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "import_run_offers" ADD CONSTRAINT "import_run_offers_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "import_run_offers" ADD CONSTRAINT "import_run_offers_import_run_id_import_runs_id_fk" FOREIGN KEY ("import_run_id") REFERENCES "public"."import_runs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "import_runs" ADD CONSTRAINT "import_runs_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "import_runs" ADD CONSTRAINT "import_runs_integration_fk" FOREIGN KEY ("account_id","integration_id") REFERENCES "public"."integrations"("account_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "import_run_offers_run_offer_uidx" ON "import_run_offers" USING btree ("import_run_id","external_offer_id");--> statement-breakpoint
CREATE INDEX "import_run_offers_run_variant_idx" ON "import_run_offers" USING btree ("import_run_id","variant_id");--> statement-breakpoint
CREATE UNIQUE INDEX "import_runs_active_integration_uidx" ON "import_runs" USING btree ("account_id","integration_id") WHERE "import_runs"."status" IN ('PENDING', 'RUNNING');--> statement-breakpoint
CREATE UNIQUE INDEX "import_runs_account_idempotency_uidx" ON "import_runs" USING btree ("account_id","idempotency_key") WHERE "import_runs"."idempotency_key" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "import_runs_account_integration_created_idx" ON "import_runs" USING btree ("account_id","integration_id","created_at" DESC NULLS LAST);