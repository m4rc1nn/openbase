CREATE TABLE "marketplace_offers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"account_id" uuid NOT NULL,
	"integration_id" uuid NOT NULL,
	"external_offer_id" text NOT NULL,
	"name" text NOT NULL,
	"external_sku" text,
	"ean" text,
	"price_gross" numeric(12, 2) DEFAULT '0.00' NOT NULL,
	"currency" text DEFAULT 'PLN' NOT NULL,
	"available_stock" integer DEFAULT 0 NOT NULL,
	"publication_status" text DEFAULT 'ACTIVE' NOT NULL,
	"raw_data" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"last_fetched_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "marketplace_offers" ADD CONSTRAINT "marketplace_offers_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "marketplace_offers" ADD CONSTRAINT "marketplace_offers_integration_fk" FOREIGN KEY ("account_id","integration_id") REFERENCES "public"."integrations"("account_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "marketplace_offers_integration_offer_uidx" ON "marketplace_offers" USING btree ("integration_id","external_offer_id");--> statement-breakpoint
CREATE INDEX "marketplace_offers_account_integration_idx" ON "marketplace_offers" USING btree ("account_id","integration_id","updated_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "marketplace_offers_account_sku_idx" ON "marketplace_offers" USING btree ("account_id","external_sku");--> statement-breakpoint
CREATE INDEX "marketplace_offers_account_ean_idx" ON "marketplace_offers" USING btree ("account_id","ean");