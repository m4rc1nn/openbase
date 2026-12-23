CREATE TABLE "delivery_order_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"account_id" uuid NOT NULL,
	"delivery_order_id" uuid NOT NULL,
	"variant_id" uuid NOT NULL,
	"quantity" integer NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "delivery_order_items_quantity_pos_chk" CHECK ("delivery_order_items"."quantity" > 0)
);
--> statement-breakpoint
CREATE TABLE "delivery_orders" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"account_id" uuid NOT NULL,
	"number" text NOT NULL,
	"supplier_name" text,
	"expected_at" timestamp with time zone,
	"notes" text,
	"status" text DEFAULT 'OPEN' NOT NULL,
	"created_by_user_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE UNIQUE INDEX "delivery_orders_account_id_uidx" ON "delivery_orders" USING btree ("account_id","id");--> statement-breakpoint
ALTER TABLE "delivery_order_items" ADD CONSTRAINT "delivery_order_items_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "delivery_order_items" ADD CONSTRAINT "delivery_order_items_order_fk" FOREIGN KEY ("account_id","delivery_order_id") REFERENCES "public"."delivery_orders"("account_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "delivery_order_items" ADD CONSTRAINT "delivery_order_items_variant_fk" FOREIGN KEY ("account_id","variant_id") REFERENCES "public"."product_variants"("account_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "delivery_orders" ADD CONSTRAINT "delivery_orders_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "delivery_order_items_order_sort_idx" ON "delivery_order_items" USING btree ("account_id","delivery_order_id","sort_order");--> statement-breakpoint
CREATE UNIQUE INDEX "delivery_orders_account_number_active_uidx" ON "delivery_orders" USING btree ("account_id","number") WHERE "delivery_orders"."deleted_at" IS NULL;--> statement-breakpoint
CREATE INDEX "delivery_orders_account_created_idx" ON "delivery_orders" USING btree ("account_id","created_at" DESC NULLS LAST,"id" DESC NULLS LAST) WHERE "delivery_orders"."deleted_at" IS NULL;