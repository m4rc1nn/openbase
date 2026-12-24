ALTER TABLE "deliveries" ALTER COLUMN "received_at" DROP DEFAULT;--> statement-breakpoint
ALTER TABLE "deliveries" ALTER COLUMN "received_at" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "inventory_levels" ADD COLUMN "min_stock_alert" integer;--> statement-breakpoint
ALTER TABLE "deliveries" ADD COLUMN "status" text DEFAULT 'RECEIVED' NOT NULL;--> statement-breakpoint
ALTER TABLE "deliveries" ADD COLUMN "planned_number" text;--> statement-breakpoint
ALTER TABLE "deliveries" ADD COLUMN "planned_at" timestamp with time zone;--> statement-breakpoint
CREATE INDEX "deliveries_account_status_effective_idx" ON "deliveries" USING btree ("account_id","status",(COALESCE("received_at", "planned_at", "created_at")) DESC,"id" DESC NULLS LAST) WHERE "deliveries"."deleted_at" IS NULL;--> statement-breakpoint
ALTER TABLE "inventory_levels" ADD CONSTRAINT "inventory_levels_min_stock_alert_non_negative_chk" CHECK ("inventory_levels"."min_stock_alert" IS NULL OR "inventory_levels"."min_stock_alert" >= 0);--> statement-breakpoint
ALTER TABLE "deliveries" ADD CONSTRAINT "deliveries_status_chk" CHECK ("deliveries"."status" IN ('DRAFT', 'RECEIVED'));