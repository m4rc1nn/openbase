DROP INDEX "webhook_events_source_event_uidx";--> statement-breakpoint
ALTER TABLE "webhook_events" ADD COLUMN "integration_id" uuid NOT NULL;--> statement-breakpoint
ALTER TABLE "webhook_events" ADD CONSTRAINT "webhook_events_integration_id_integrations_id_fk" FOREIGN KEY ("integration_id") REFERENCES "public"."integrations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "orders_account_created_id_idx" ON "orders" USING btree ("account_id","created_at" DESC NULLS LAST,"id" DESC NULLS LAST);--> statement-breakpoint
CREATE UNIQUE INDEX "webhook_events_source_integration_event_uidx" ON "webhook_events" USING btree ("source","integration_id","external_event_id");--> statement-breakpoint
CREATE INDEX "webhook_events_integration_idx" ON "webhook_events" USING btree ("integration_id");