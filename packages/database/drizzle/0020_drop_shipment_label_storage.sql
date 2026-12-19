ALTER TABLE "shipments" DROP COLUMN IF EXISTS "label_object_key";--> statement-breakpoint
ALTER TABLE "shipments" DROP COLUMN IF EXISTS "label_size_bytes";--> statement-breakpoint
DROP TABLE IF EXISTS "shipment_labels";
