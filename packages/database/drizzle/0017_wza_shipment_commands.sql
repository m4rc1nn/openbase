CREATE TABLE IF NOT EXISTS "shipment_commands" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"account_id" uuid NOT NULL,
	"order_id" uuid NOT NULL,
	"integration_id" uuid NOT NULL,
	"dispatch_idempotency_key" text NOT NULL,
	"package_index" integer NOT NULL,
	"command_id" text NOT NULL,
	"status" text DEFAULT 'PENDING' NOT NULL,
	"external_shipment_id" text,
	"carrier_id" text,
	"tracking_numbers" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"error_message" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "shipment_commands" ADD CONSTRAINT "shipment_commands_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shipment_commands" ADD CONSTRAINT "shipment_commands_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shipment_commands" ADD CONSTRAINT "shipment_commands_integration_id_integrations_id_fk" FOREIGN KEY ("integration_id") REFERENCES "public"."integrations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "shipment_commands_account_dispatch_pkg_uidx" ON "shipment_commands" USING btree ("account_id","dispatch_idempotency_key","package_index");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "shipment_commands_account_command_uidx" ON "shipment_commands" USING btree ("account_id","command_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "shipment_commands_order_idx" ON "shipment_commands" USING btree ("order_id");
