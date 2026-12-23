ALTER TABLE "delivery_items" ADD COLUMN "delivery_order_item_id" uuid;--> statement-breakpoint
ALTER TABLE "delivery_order_items" ADD COLUMN "received_quantity" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "delivery_order_items_account_id_uidx" ON "delivery_order_items" USING btree ("account_id","id");--> statement-breakpoint
ALTER TABLE "delivery_items" ADD CONSTRAINT "delivery_items_delivery_order_item_fk" FOREIGN KEY ("account_id","delivery_order_item_id") REFERENCES "public"."delivery_order_items"("account_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "delivery_order_items" ADD CONSTRAINT "delivery_order_items_received_qty_chk" CHECK ("delivery_order_items"."received_quantity" >= 0 AND "delivery_order_items"."received_quantity" <= "delivery_order_items"."quantity");
