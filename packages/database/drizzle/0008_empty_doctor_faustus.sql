CREATE TABLE "marketplace_offer_sync_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"account_id" uuid NOT NULL,
	"integration_id" uuid NOT NULL,
	"status" text DEFAULT 'PENDING' NOT NULL,
	"fetched_count" integer DEFAULT 0 NOT NULL,
	"processed_count" integer DEFAULT 0 NOT NULL,
	"failed_count" integer DEFAULT 0 NOT NULL,
	"last_processed_cursor" text,
	"started_at" timestamp with time zone,
	"completed_at" timestamp with time zone,
	"error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "marketplace_offer_sync_runs" ADD CONSTRAINT "marketplace_offer_sync_runs_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "marketplace_offer_sync_runs" ADD CONSTRAINT "marketplace_offer_sync_runs_integration_fk" FOREIGN KEY ("account_id","integration_id") REFERENCES "public"."integrations"("account_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "marketplace_offer_sync_runs_active_integration_uidx" ON "marketplace_offer_sync_runs" USING btree ("account_id","integration_id") WHERE "marketplace_offer_sync_runs"."status" IN ('PENDING', 'RUNNING');--> statement-breakpoint
CREATE INDEX "marketplace_offer_sync_runs_account_integration_created_idx" ON "marketplace_offer_sync_runs" USING btree ("account_id","integration_id","created_at" DESC NULLS LAST);