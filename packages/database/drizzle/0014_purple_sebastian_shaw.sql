CREATE TABLE "order_sync_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"account_id" uuid NOT NULL,
	"integration_id" uuid NOT NULL,
	"outbox_event_id" uuid,
	"workflow_id" text,
	"trigger_source" text DEFAULT 'MANUAL' NOT NULL,
	"status" text DEFAULT 'PENDING' NOT NULL,
	"fetched_count" integer DEFAULT 0 NOT NULL,
	"persisted_count" integer DEFAULT 0 NOT NULL,
	"pages_processed" integer DEFAULT 0 NOT NULL,
	"last_processed_cursor" text,
	"started_at" timestamp with time zone,
	"completed_at" timestamp with time zone,
	"error_code" text,
	"error_message" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "order_sync_runs" ADD CONSTRAINT "order_sync_runs_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_sync_runs" ADD CONSTRAINT "order_sync_runs_outbox_event_id_outbox_events_id_fk" FOREIGN KEY ("outbox_event_id") REFERENCES "public"."outbox_events"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_sync_runs" ADD CONSTRAINT "order_sync_runs_integration_fk" FOREIGN KEY ("account_id","integration_id") REFERENCES "public"."integrations"("account_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "order_sync_runs_active_integration_uidx" ON "order_sync_runs" USING btree ("account_id","integration_id") WHERE "order_sync_runs"."status" IN ('PENDING', 'RUNNING');--> statement-breakpoint
CREATE INDEX "order_sync_runs_account_integration_created_idx" ON "order_sync_runs" USING btree ("account_id","integration_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "order_sync_runs_outbox_event_idx" ON "order_sync_runs" USING btree ("outbox_event_id");