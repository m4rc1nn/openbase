ALTER TABLE "deliveries" ADD COLUMN IF NOT EXISTS "receive_idempotency_key" text;--> statement-breakpoint
ALTER TABLE "deliveries" ADD COLUMN IF NOT EXISTS "receive_request_hash" text;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "deliveries_account_receive_idempotency_uidx" ON "deliveries" USING btree ("account_id","receive_idempotency_key") WHERE "deliveries"."receive_idempotency_key" IS NOT NULL;
